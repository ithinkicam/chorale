package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/ithinkicam/chorale/internal/service"
)

// Version is the version of the client API.
const Version = 1

// MaxServerMessageBytes is the largest message the service reads from a client.
const MaxServerMessageBytes = 4 << 20

// JSON-RPC's own error codes.
const (
	CodeParseError     = -32700
	CodeInvalidRequest = -32600
	CodeMethodNotFound = -32601
	CodeInvalidParams  = -32602
	CodeInternalError  = -32603
)

// Backend is what the service's methods act on.
type Backend interface {
	Start(ctx context.Context, folder string) (string, error)
	List() []service.SessionInfo
	Prompt(session, text string) error
	Cancel(session string) error
	Stop(session string) error
	Subscribe(o *service.Outbox, session string, after int64, response []byte) error
	Unsubscribe(o *service.Outbox, session string, response []byte) error
	Approvals() []service.Approval
	Answer(request, option string) error
}

// Subscriber is a Backend that tells a subscription the number of the last event of its replay.
// The server uses it for session.subscribe when the backend has it.
type Subscriber interface {
	SubscribeFrom(o *service.Outbox, session string, after int64, respond func(lastSeq int64) []byte) error
}

// Options configure a Server.
type Options struct {
	// Version is the service's version, as service.status reports it.
	Version string
	// Log receives a line for each connection. Nil discards them.
	Log *log.Logger
	// Adapters returns the process identifiers of the running adapters. Nil means none.
	Adapters func() []int
}

// Server serves the client API over WebSocket at /v1.
type Server struct {
	backend Backend
	opts    Options
	http    *http.Server

	ctx     context.Context
	cancel  context.CancelFunc
	mu      sync.Mutex
	closing bool
	clients sync.WaitGroup
}

// NewServer returns a server for backend.
func NewServer(backend Backend, opts Options) *Server {
	if opts.Log == nil {
		opts.Log = log.New(io.Discard, "", 0)
	}
	if opts.Adapters == nil {
		opts.Adapters = func() []int { return nil }
	}
	ctx, cancel := context.WithCancel(context.Background())
	s := &Server{backend: backend, opts: opts, ctx: ctx, cancel: cancel}
	mux := http.NewServeMux()
	mux.HandleFunc("/v1", s.serveWebSocket)
	s.http = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
		ErrorLog:          opts.Log,
		BaseContext:       func(net.Listener) context.Context { return ctx },
	}
	return s
}

// Serve accepts connections on ln until Close. Each connection's peer is checked first.
func (s *Server) Serve(ln *net.UnixListener) error {
	err := s.http.Serve(&peerListener{UnixListener: ln, log: s.opts.Log, adapters: s.opts.Adapters})
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

// Close stops accepting connections and closes every client's.
func (s *Server) Close() error {
	s.mu.Lock()
	s.closing = true
	s.mu.Unlock()
	s.cancel()
	err := s.http.Close()
	s.clients.Wait()
	return err
}

type peerListener struct {
	*net.UnixListener
	log      *log.Logger
	adapters func() []int
}

func (l *peerListener) Accept() (net.Conn, error) {
	for {
		conn, err := l.AcceptUnix()
		if err != nil {
			return nil, err
		}
		pid, err := peerProcess(conn, l.adapters())
		if err != nil {
			l.log.Printf("refused a connection: %v", err)
			_ = conn.Close() // the connection is refused either way
			continue
		}
		l.log.Printf("connection from process %d", pid)
		return conn, nil
	}
}

func (s *Server) serveWebSocket(w http.ResponseWriter, r *http.Request) {
	if !s.addClient() {
		http.Error(w, "The service is shutting down.", http.StatusServiceUnavailable)
		return
	}
	defer s.clients.Done()
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	conn.SetReadLimit(MaxServerMessageBytes)
	ctx, cancel := context.WithCancel(s.ctx)
	defer cancel()

	o := service.NewOutbox()
	defer o.Close()
	writerDone := make(chan struct{})
	go func() {
		defer close(writerDone)
		defer cancel()
		for {
			frame, err := o.Next(ctx)
			if err != nil {
				return
			}
			if err := conn.Write(ctx, websocket.MessageText, frame); err != nil {
				return
			}
		}
	}()

	go func() {
		select {
		case <-o.Done():
			_ = conn.CloseNow() // the client stopped reading, so its connection ends even mid-write
		case <-ctx.Done():
		}
	}()

	for {
		kind, data, err := conn.Read(ctx)
		if err != nil {
			break
		}
		if kind != websocket.MessageText {
			o.PushResponse(errorFrame(json.RawMessage("null"), CodeInvalidRequest, "A request must be a text message."))
			continue
		}
		s.handle(ctx, o, data)
	}
	cancel()
	<-writerDone
	_ = conn.CloseNow() // the client has gone or the service is stopping
}

// addClient counts a client in, unless Close has begun.
func (s *Server) addClient() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closing {
		return false
	}
	s.clients.Add(1)
	return true
}

type request struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type response struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

func (s *Server) handle(ctx context.Context, o *service.Outbox, data []byte) {
	var req request
	if err := json.Unmarshal(data, &req); err != nil {
		o.PushResponse(errorFrame(json.RawMessage("null"), CodeParseError, "The request is not valid JSON."))
		return
	}
	id := req.ID
	notification := len(id) == 0
	if notification {
		id = json.RawMessage("null")
	}
	if req.JSONRPC != "2.0" || req.Method == "" {
		o.PushResponse(errorFrame(id, CodeInvalidRequest, `A request needs "jsonrpc" set to "2.0" and a method.`))
		return
	}
	push := func(frame []byte) {
		if !notification {
			o.PushResponse(frame)
		}
	}

	result, err := s.call(ctx, o, req.Method, req.Params, id, notification)
	switch {
	case err != nil:
		push(errorFromErr(id, err))
	case result != nil:
		push(resultFrame(id, result))
	}
}

var empty = struct{}{}

func (s *Server) call(ctx context.Context, o *service.Outbox, method string, raw json.RawMessage, id json.RawMessage, notification bool) (any, error) {
	p, err := newParams(raw)
	if err != nil {
		return nil, err
	}
	switch method {
	case "service.status":
		return map[string]any{"version": s.opts.Version, "api": Version}, nil
	case "session.start":
		folder, err := p.str("folder")
		if err != nil {
			return nil, err
		}
		session, err := s.backend.Start(ctx, folder)
		if err != nil {
			return nil, err
		}
		return map[string]string{"session": session}, nil
	case "session.list":
		return map[string]any{"sessions": nonNil(s.backend.List())}, nil
	case "session.prompt":
		session, text, err := p.strs("session", "text")
		if err != nil {
			return nil, err
		}
		return empty, s.backend.Prompt(session, text)
	case "session.cancel":
		session, err := p.str("session")
		if err != nil {
			return nil, err
		}
		return empty, s.backend.Cancel(session)
	case "session.stop":
		session, err := p.str("session")
		if err != nil {
			return nil, err
		}
		return empty, s.backend.Stop(session)
	case "session.subscribe":
		session, err := p.str("session")
		if err != nil {
			return nil, err
		}
		after, err := p.after()
		if err != nil {
			return nil, err
		}
		if sb, ok := s.backend.(Subscriber); ok {
			return nil, sb.SubscribeFrom(o, session, after, func(lastSeq int64) []byte {
				if notification {
					return nil
				}
				return resultFrame(id, map[string]int64{"lastSeq": lastSeq})
			})
		}
		return nil, s.backend.Subscribe(o, session, after, s.queuedResponse(id, notification))
	case "session.unsubscribe":
		session, err := p.str("session")
		if err != nil {
			return nil, err
		}
		return nil, s.backend.Unsubscribe(o, session, s.queuedResponse(id, notification))
	case "approvals.list":
		return map[string]any{"approvals": nonNil(s.backend.Approvals())}, nil
	case "approvals.answer":
		request, option, err := p.strs("request", "option")
		if err != nil {
			return nil, err
		}
		return empty, s.backend.Answer(request, option)
	default:
		return nil, &service.Error{Code: CodeMethodNotFound, Message: fmt.Sprintf("There is no method called %s.", method)}
	}
}

func (s *Server) queuedResponse(id json.RawMessage, notification bool) []byte {
	if notification {
		return nil
	}
	return resultFrame(id, empty)
}

func nonNil[T any](items []T) []T {
	if items == nil {
		return []T{}
	}
	return items
}

type params map[string]json.RawMessage

func newParams(raw json.RawMessage) (params, error) {
	p := params{}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return p, nil
	}
	if trimmed[0] != '{' || json.Unmarshal(trimmed, &p) != nil {
		return nil, invalidParams("The params must be an object.")
	}
	return p, nil
}

func (p params) str(name string) (string, error) {
	raw, ok := p[name]
	if !ok {
		return "", invalidParams(fmt.Sprintf("The %s parameter is missing.", name))
	}
	var s *string
	if json.Unmarshal(raw, &s) != nil || s == nil {
		return "", invalidParams(fmt.Sprintf("The %s parameter must be a string.", name))
	}
	return *s, nil
}

func (p params) strs(first, second string) (string, string, error) {
	a, err := p.str(first)
	if err != nil {
		return "", "", err
	}
	b, err := p.str(second)
	if err != nil {
		return "", "", err
	}
	return a, b, nil
}

func (p params) after() (int64, error) {
	raw, ok := p["after"]
	if !ok {
		return 0, invalidParams("The after parameter is missing.")
	}
	var after *int64
	if json.Unmarshal(raw, &after) != nil || after == nil {
		return 0, invalidParams("The after parameter must be a whole number.")
	}
	if *after < 0 {
		return 0, invalidParams("The after parameter must not be negative.")
	}
	return *after, nil
}

func invalidParams(message string) *service.Error {
	return &service.Error{Code: CodeInvalidParams, Message: message}
}

func resultFrame(id json.RawMessage, result any) []byte {
	data, err := json.Marshal(response{JSONRPC: "2.0", ID: id, Result: result})
	if err != nil {
		return errorFrame(id, CodeInternalError, "The result could not be encoded.")
	}
	return data
}

func errorFromErr(id json.RawMessage, err error) []byte {
	var serr *service.Error
	if errors.As(err, &serr) {
		return errorFrame(id, serr.Code, serr.Message)
	}
	return errorFrame(id, CodeInternalError, err.Error())
}

func errorFrame(id json.RawMessage, code int, message string) []byte {
	data, err := json.Marshal(response{JSONRPC: "2.0", ID: id, Error: &rpcError{Code: code, Message: message}})
	if err != nil {
		return []byte(`{"jsonrpc":"2.0","id":null,"error":{"code":-32603,"message":"The error could not be encoded."}}`)
	}
	return data
}
