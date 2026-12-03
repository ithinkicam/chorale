package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"sync"

	"github.com/coder/websocket"

	"github.com/ithinkicam/chorale/internal/service"
)

// MaxClientMessageBytes is the largest message the client reads, enough for the event of the longest prompt.
const MaxClientMessageBytes = 8 << 20

// ErrClosed is the error a client returns once its connection has ended.
var ErrClosed = errors.New("the connection to the service has ended")

// Error is an error the service answered a request with.
type Error struct {
	Code    int
	Message string
}

func (e *Error) Error() string {
	return fmt.Sprintf("%s (code %d)", e.Message, e.Code)
}

type answer struct {
	Result json.RawMessage `json:"result"`
	Error  *rpcError       `json:"error"`
}

// Client is a connection to the service's API.
type Client struct {
	conn   *websocket.Conn
	cancel context.CancelFunc
	done   chan struct{}

	mu      sync.Mutex
	nextID  int64
	pending map[int64]chan answer
	events  []service.Event
	arrived chan struct{}
	err     error
}

// Dial connects to the service listening on the Unix socket at path.
func Dial(ctx context.Context, path string) (*Client, error) {
	httpClient := &http.Client{Transport: &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			var d net.Dialer
			return d.DialContext(ctx, "unix", path)
		},
	}}
	conn, resp, err := websocket.Dial(ctx, "ws://chorale/v1", &websocket.DialOptions{HTTPClient: httpClient})
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close() // the handshake's body is never read
	}
	if err != nil {
		return nil, err
	}
	conn.SetReadLimit(MaxClientMessageBytes)
	readCtx, cancel := context.WithCancel(context.Background())
	c := &Client{
		conn:    conn,
		cancel:  cancel,
		done:    make(chan struct{}),
		pending: make(map[int64]chan answer),
		arrived: make(chan struct{}),
	}
	go c.read(readCtx)
	return c, nil
}

// Call sends a request and decodes its result into result, unless result is nil.
// An error the service answered with is an *Error.
func (c *Client) Call(ctx context.Context, method string, params, result any) error {
	c.mu.Lock()
	if c.err != nil {
		err := c.err
		c.mu.Unlock()
		return err
	}
	c.nextID++
	id := c.nextID
	reply := make(chan answer, 1)
	c.pending[id] = reply
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		delete(c.pending, id)
		c.mu.Unlock()
	}()

	req := map[string]any{"jsonrpc": "2.0", "id": id, "method": method}
	if params != nil {
		req["params"] = params
	}
	data, err := json.Marshal(req)
	if err != nil {
		return err
	}
	if err := c.conn.Write(ctx, websocket.MessageText, data); err != nil {
		return err
	}
	select {
	case a := <-reply:
		if a.Error != nil {
			return &Error{Code: a.Error.Code, Message: a.Error.Message}
		}
		if result == nil {
			return nil
		}
		return json.Unmarshal(a.Result, result)
	case <-c.done:
		return c.closedErr()
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Next returns the next event the service sent, in order.
func (c *Client) Next(ctx context.Context) (service.Event, error) {
	for {
		c.mu.Lock()
		if len(c.events) > 0 {
			e := c.events[0]
			c.events = c.events[1:]
			c.mu.Unlock()
			return e, nil
		}
		arrived, err := c.arrived, c.err
		c.mu.Unlock()
		if err != nil {
			return service.Event{}, err
		}
		select {
		case <-arrived:
		case <-ctx.Done():
			return service.Event{}, ctx.Err()
		}
	}
}

// Done returns a channel that is closed once the connection has ended.
func (c *Client) Done() <-chan struct{} {
	return c.done
}

// Close ends the connection.
func (c *Client) Close() error {
	err := c.conn.Close(websocket.StatusNormalClosure, "")
	c.cancel()
	<-c.done
	return err
}

func (c *Client) closedErr() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.err
}

func (c *Client) read(ctx context.Context) {
	defer close(c.done)
	for {
		_, data, err := c.conn.Read(ctx)
		if err != nil {
			c.mu.Lock()
			c.err = fmt.Errorf("%w: %w", ErrClosed, err)
			close(c.arrived)
			c.mu.Unlock()
			return
		}
		var frame struct {
			ID     *int64          `json:"id"`
			Method string          `json:"method"`
			Params json.RawMessage `json:"params"`
			answer
		}
		if json.Unmarshal(data, &frame) != nil {
			continue
		}
		c.mu.Lock()
		switch {
		case frame.Method == "session.event":
			var e service.Event
			if json.Unmarshal(frame.Params, &e) == nil {
				c.events = append(c.events, e)
				close(c.arrived)
				c.arrived = make(chan struct{})
			}
		case frame.ID != nil:
			if reply, ok := c.pending[*frame.ID]; ok {
				reply <- frame.answer
			}
		}
		c.mu.Unlock()
	}
}
