package termtest

import (
	"bytes"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/coder/websocket"
)

// Proxy sits between a client and the service. It forwards the client API's frames, and can
// drop a connection before or after it forwards a named method, drop connections on demand, and
// hold back events until they are released.
type Proxy struct {
	// Socket is the path clients connect to.
	Socket string

	upstream string
	http     *http.Server

	mu         sync.Mutex
	dropBefore map[string]bool
	dropAfter  map[string]bool
	holding    bool
	conns      map[*proxied]bool
}

type proxied struct {
	client, service *websocket.Conn
	cancel          context.CancelFunc

	mu      sync.Mutex
	dropIDs map[string]bool
	held    [][]byte
}

// StartProxy starts a proxy to the service socket at upstream, on a short temporary socket,
// and stops it when the test ends.
func StartProxy(t testing.TB, upstream string) *Proxy {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "ch-")
	if err != nil {
		t.Fatalf("creating a temporary folder under /tmp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) }) // a leftover temporary folder is harmless
	p := &Proxy{
		Socket:     filepath.Join(dir, "proxy.sock"),
		upstream:   upstream,
		dropBefore: map[string]bool{},
		dropAfter:  map[string]bool{},
		conns:      map[*proxied]bool{},
	}
	ln, err := net.Listen("unix", p.Socket)
	if err != nil {
		t.Fatalf("listening on %s: %v", p.Socket, err)
	}
	p.http = &http.Server{Handler: http.HandlerFunc(p.serve)}
	go func() { _ = p.http.Serve(ln) }() // Serve ends with the server's Close, which the test's cleanup calls
	t.Cleanup(func() {
		p.Drop()
		_ = p.http.Close() // the test is over with the proxy
	})
	return p
}

// DropBefore makes the proxy drop the connection the next time it sees method, without forwarding it.
func (p *Proxy) DropBefore(method string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.dropBefore[method] = true
}

// DropAfter makes the proxy forward the next request for method, and drop the connection when
// the service's answer comes back, without passing it on.
func (p *Proxy) DropAfter(method string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.dropAfter[method] = true
}

// Drop closes every connection through the proxy now.
func (p *Proxy) Drop() {
	p.mu.Lock()
	conns := make([]*proxied, 0, len(p.conns))
	for c := range p.conns {
		conns = append(conns, c)
	}
	p.mu.Unlock()
	for _, c := range conns {
		c.close()
	}
}

// Hold makes the proxy keep back every event the service sends, in order, until Release.
func (p *Proxy) Hold() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.holding = true
}

// Release passes on the events held back, in order, and stops holding.
func (p *Proxy) Release() {
	p.mu.Lock()
	p.holding = false
	conns := make([]*proxied, 0, len(p.conns))
	for c := range p.conns {
		conns = append(conns, c)
	}
	p.mu.Unlock()
	for _, c := range conns {
		c.flush()
	}
}

func (p *Proxy) serve(w http.ResponseWriter, r *http.Request) {
	client, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	client.SetReadLimit(-1)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	service, err := p.dialService(ctx)
	if err != nil {
		_ = client.CloseNow() // the service can't be reached, so neither can the proxy
		return
	}
	service.SetReadLimit(-1)
	c := &proxied{client: client, service: service, cancel: cancel, dropIDs: map[string]bool{}}
	p.mu.Lock()
	p.conns[c] = true
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		delete(p.conns, c)
		p.mu.Unlock()
		c.close()
	}()

	go p.fromService(ctx, c)
	p.fromClient(ctx, c)
}

func (p *Proxy) dialService(ctx context.Context) (*websocket.Conn, error) {
	httpClient := &http.Client{Transport: &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			var d net.Dialer
			return d.DialContext(ctx, "unix", p.upstream)
		},
	}}
	conn, resp, err := websocket.Dial(ctx, "ws://chorale/v1", &websocket.DialOptions{HTTPClient: httpClient})
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close() // the handshake's body is never read
	}
	return conn, err
}

type frame struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
}

func (p *Proxy) fromClient(ctx context.Context, c *proxied) {
	for {
		kind, data, err := c.client.Read(ctx)
		if err != nil {
			return
		}
		var f frame
		_ = json.Unmarshal(data, &f) // a frame that isn't JSON is forwarded for the service to refuse
		p.mu.Lock()
		before, after := p.dropBefore[f.Method], p.dropAfter[f.Method]
		delete(p.dropBefore, f.Method)
		delete(p.dropAfter, f.Method)
		p.mu.Unlock()
		if before {
			return
		}
		if after {
			c.mu.Lock()
			c.dropIDs[string(bytes.TrimSpace(f.ID))] = true
			c.mu.Unlock()
		}
		if err := c.service.Write(ctx, kind, data); err != nil {
			return
		}
	}
}

func (p *Proxy) fromService(ctx context.Context, c *proxied) {
	defer c.close()
	for {
		kind, data, err := c.service.Read(ctx)
		if err != nil {
			return
		}
		var f frame
		_ = json.Unmarshal(data, &f) // a frame that isn't JSON is passed on as it is
		if f.Method == "" && len(f.ID) > 0 {
			c.mu.Lock()
			drop := c.dropIDs[string(bytes.TrimSpace(f.ID))]
			c.mu.Unlock()
			if drop {
				return
			}
		}
		if f.Method == "session.event" {
			p.mu.Lock()
			holding := p.holding
			p.mu.Unlock()
			c.mu.Lock()
			if holding || len(c.held) > 0 {
				c.held = append(c.held, data)
				c.mu.Unlock()
				continue
			}
			c.mu.Unlock()
		}
		if err := c.client.Write(ctx, kind, data); err != nil {
			return
		}
	}
}

func (c *proxied) flush() {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, data := range c.held {
		if err := c.client.Write(context.Background(), websocket.MessageText, data); err != nil {
			break
		}
	}
	c.held = nil
}

func (c *proxied) close() {
	c.cancel()
	_ = c.client.CloseNow()  // the connection is being dropped
	_ = c.service.CloseNow() // the connection is being dropped
}
