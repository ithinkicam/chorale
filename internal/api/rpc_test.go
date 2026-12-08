package api

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/service"
)

type call struct {
	method string
	args   []any
}

type fakeBackend struct {
	mu        sync.Mutex
	calls     []call
	err       error
	sessions  []service.SessionInfo
	approvals []service.Approval
	lastSeq   int64
}

func (f *fakeBackend) record(method string, args ...any) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, call{method, args})
	return f.err
}

func (f *fakeBackend) recorded() []call {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]call(nil), f.calls...)
}

func (f *fakeBackend) Start(_ context.Context, folder string) (string, error) {
	return "s-1", f.record("Start", folder)
}

func (f *fakeBackend) List() []service.SessionInfo {
	_ = f.record("List") // List has no error to return
	return f.sessions
}

func (f *fakeBackend) Prompt(session, text string) error { return f.record("Prompt", session, text) }
func (f *fakeBackend) Cancel(session string) error       { return f.record("Cancel", session) }
func (f *fakeBackend) Stop(session string) error         { return f.record("Stop", session) }

func (f *fakeBackend) Subscribe(o *service.Outbox, session string, after int64, respond func(lastSeq int64) []byte) error {
	if err := f.record("Subscribe", session, after); err != nil {
		return err
	}
	if response := respond(f.lastSeq); response != nil {
		o.PushResponse(response)
	}
	return nil
}

func (f *fakeBackend) Unsubscribe(o *service.Outbox, session string, response []byte) error {
	if err := f.record("Unsubscribe", session); err != nil {
		return err
	}
	o.PushResponse(response)
	return nil
}

func (f *fakeBackend) Approvals() []service.Approval {
	_ = f.record("Approvals") // Approvals has no error to return
	return f.approvals
}

func (f *fakeBackend) Answer(request, option string) error {
	return f.record("Answer", request, option)
}

type reply struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  json.RawMessage `json:"result"`
	Error   *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func handle(t *testing.T, b Backend, request string) reply {
	t.Helper()
	s := NewServer(b, Options{Version: "1.2.3"})
	o := service.NewOutbox()
	s.handle(context.Background(), o, []byte(request))
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	data, err := o.Next(ctx)
	if err != nil {
		t.Fatalf("no response to %s: %v", request, err)
	}
	var r reply
	if err := json.Unmarshal(data, &r); err != nil {
		t.Fatalf("the response %s is not JSON: %v", data, err)
	}
	if r.JSONRPC != "2.0" {
		t.Errorf("the response %s has jsonrpc %q, want 2.0", data, r.JSONRPC)
	}
	return r
}

func assertError(t *testing.T, r reply, code int, mentions string) {
	t.Helper()
	if r.Error == nil {
		t.Fatalf("the response has the result %s, want error %d", r.Result, code)
	}
	if r.Error.Code != code {
		t.Errorf("the error code is %d (%s), want %d", r.Error.Code, r.Error.Message, code)
	}
	if !strings.Contains(r.Error.Message, mentions) {
		t.Errorf("the error message %q doesn't mention %q", r.Error.Message, mentions)
	}
}

func TestSubscribingRequiresAfter(t *testing.T) {
	b := &fakeBackend{}
	r := handle(t, b, `{"jsonrpc":"2.0","id":1,"method":"session.subscribe","params":{"session":"s-1"}}`)
	assertError(t, r, -32602, "after")
	if got := b.recorded(); len(got) != 0 {
		t.Errorf("the backend was called %v, want not at all", got)
	}
}

func TestSubscribingAfterZeroIsAccepted(t *testing.T) {
	b := &fakeBackend{lastSeq: 4}
	r := handle(t, b, `{"jsonrpc":"2.0","id":1,"method":"session.subscribe","params":{"session":"s-1","after":0}}`)
	if r.Error != nil {
		t.Fatalf("the response is error %+v, want a result", *r.Error)
	}
	if string(r.Result) != `{"lastSeq":4}` || string(r.ID) != "1" {
		t.Errorf("the response is id %s with result %s, want id 1 with lastSeq 4", r.ID, r.Result)
	}
	got := b.recorded()
	if len(got) != 1 || got[0].method != "Subscribe" || got[0].args[0] != "s-1" || got[0].args[1] != int64(0) {
		t.Errorf("the backend was called %v, want Subscribe s-1 after 0", got)
	}
}

func TestSubscribingAfterANegativeNumberIsRefused(t *testing.T) {
	b := &fakeBackend{}
	r := handle(t, b, `{"jsonrpc":"2.0","id":1,"method":"session.subscribe","params":{"session":"s-1","after":-1}}`)
	assertError(t, r, -32602, "after")
	if got := b.recorded(); len(got) != 0 {
		t.Errorf("the backend was called %v, want not at all", got)
	}
}

func TestWronglyTypedParametersAreRefusedNamingThem(t *testing.T) {
	for _, tt := range []struct {
		request, param string
	}{
		{`{"jsonrpc":"2.0","id":1,"method":"session.subscribe","params":{"session":"s-1","after":"3"}}`, "after"},
		{`{"jsonrpc":"2.0","id":1,"method":"session.subscribe","params":{"session":"s-1","after":1.5}}`, "after"},
		{`{"jsonrpc":"2.0","id":1,"method":"session.prompt","params":{"session":5,"text":"hi"}}`, "session"},
		{`{"jsonrpc":"2.0","id":1,"method":"session.prompt","params":{"session":"s-1","text":["hi"]}}`, "text"},
		{`{"jsonrpc":"2.0","id":1,"method":"session.start","params":{"folder":true}}`, "folder"},
		{`{"jsonrpc":"2.0","id":1,"method":"approvals.answer","params":{"request":"r","option":null}}`, "option"},
	} {
		b := &fakeBackend{}
		assertError(t, handle(t, b, tt.request), -32602, tt.param)
		if got := b.recorded(); len(got) != 0 {
			t.Errorf("for %s the backend was called %v, want not at all", tt.request, got)
		}
	}
}

func TestEachMissingParameterIsNamed(t *testing.T) {
	for _, tt := range []struct {
		method, params, param string
	}{
		{"session.start", `{}`, "folder"},
		{"session.prompt", `{"text":"hi"}`, "session"},
		{"session.prompt", `{"session":"s-1"}`, "text"},
		{"session.cancel", `{}`, "session"},
		{"session.stop", `{}`, "session"},
		{"session.subscribe", `{"after":0}`, "session"},
		{"session.unsubscribe", `{}`, "session"},
		{"approvals.answer", `{"option":"allow"}`, "request"},
		{"approvals.answer", `{"request":"s-1-r1"}`, "option"},
		{"session.prompt", ``, "session"},
	} {
		b := &fakeBackend{}
		request := `{"jsonrpc":"2.0","id":1,"method":"` + tt.method + `"`
		if tt.params != "" {
			request += `,"params":` + tt.params
		}
		request += `}`
		assertError(t, handle(t, b, request), -32602, tt.param)
		if got := b.recorded(); len(got) != 0 {
			t.Errorf("for %s the backend was called %v, want not at all", request, got)
		}
	}
}

func TestParametersThatAreNotAnObjectAreRefused(t *testing.T) {
	r := handle(t, &fakeBackend{}, `{"jsonrpc":"2.0","id":1,"method":"session.prompt","params":["s-1","hi"]}`)
	assertError(t, r, -32602, "params")
}

func TestEveryMethodReachesTheBackend(t *testing.T) {
	for _, tt := range []struct {
		request, method, result string
		args                    []any
	}{
		{`{"jsonrpc":"2.0","id":1,"method":"session.start","params":{"folder":"/work"}}`, "Start", `{"session":"s-1"}`, []any{"/work"}},
		{`{"jsonrpc":"2.0","id":1,"method":"session.prompt","params":{"session":"s-1","text":"hi"}}`, "Prompt", `{}`, []any{"s-1", "hi"}},
		{`{"jsonrpc":"2.0","id":1,"method":"session.prompt","params":{"session":"s-1","text":""}}`, "Prompt", `{}`, []any{"s-1", ""}},
		{`{"jsonrpc":"2.0","id":1,"method":"session.cancel","params":{"session":"s-1"}}`, "Cancel", `{}`, []any{"s-1"}},
		{`{"jsonrpc":"2.0","id":1,"method":"session.stop","params":{"session":"s-1"}}`, "Stop", `{}`, []any{"s-1"}},
		{`{"jsonrpc":"2.0","id":1,"method":"session.unsubscribe","params":{"session":"s-1"}}`, "Unsubscribe", `{}`, []any{"s-1"}},
		{`{"jsonrpc":"2.0","id":1,"method":"approvals.answer","params":{"request":"s-1-r1","option":"allow"}}`, "Answer", `{}`, []any{"s-1-r1", "allow"}},
	} {
		b := &fakeBackend{}
		r := handle(t, b, tt.request)
		if r.Error != nil {
			t.Errorf("for %s the response is error %+v, want a result", tt.request, *r.Error)
			continue
		}
		if string(r.Result) != tt.result {
			t.Errorf("for %s the result is %s, want %s", tt.request, r.Result, tt.result)
		}
		got := b.recorded()
		if len(got) != 1 || got[0].method != tt.method || len(got[0].args) != len(tt.args) {
			t.Errorf("for %s the backend was called %v, want %s %v", tt.request, got, tt.method, tt.args)
			continue
		}
		for i := range tt.args {
			if got[0].args[i] != tt.args[i] {
				t.Errorf("for %s the backend was called %v, want %s %v", tt.request, got, tt.method, tt.args)
			}
		}
	}
}

func TestAnUnknownMethodIsRefused(t *testing.T) {
	r := handle(t, &fakeBackend{}, `{"jsonrpc":"2.0","id":"a","method":"session.delete","params":{"session":"s-1"}}`)
	assertError(t, r, -32601, "session.delete")
	if string(r.ID) != `"a"` {
		t.Errorf("the response's id is %s, want \"a\"", r.ID)
	}
}

func TestARequestThatIsNotJSONIsAParseError(t *testing.T) {
	r := handle(t, &fakeBackend{}, `{"jsonrpc":`)
	assertError(t, r, -32700, "")
	if string(r.ID) != "null" {
		t.Errorf("the response's id is %s, want null", r.ID)
	}
}

func TestARequestWithoutAMethodIsInvalid(t *testing.T) {
	assertError(t, handle(t, &fakeBackend{}, `{"jsonrpc":"2.0","id":1}`), -32600, "")
	assertError(t, handle(t, &fakeBackend{}, `{"jsonrpc":"1.0","id":1,"method":"service.status"}`), -32600, "")
}

func TestServiceStatusGivesTheVersionAndAPI(t *testing.T) {
	r := handle(t, &fakeBackend{}, `{"jsonrpc":"2.0","id":1,"method":"service.status"}`)
	if want := `{"api":1,"version":"1.2.3"}`; string(r.Result) != want {
		t.Errorf("the result is %s, want %s", r.Result, want)
	}
}

func TestEmptyListsAreEmptyArrays(t *testing.T) {
	for method, want := range map[string]string{
		"session.list":   `{"sessions":[]}`,
		"approvals.list": `{"approvals":[]}`,
	} {
		r := handle(t, &fakeBackend{}, `{"jsonrpc":"2.0","id":1,"method":"`+method+`"}`)
		if string(r.Result) != want {
			t.Errorf("%s returned %s, want %s", method, r.Result, want)
		}
	}
}

func TestListsCarryTheirFields(t *testing.T) {
	b := &fakeBackend{
		sessions: []service.SessionInfo{{Session: "s-1", Folder: "/work", State: service.StateReady, LastSeq: 2}},
		approvals: []service.Approval{{Session: "s-1", Request: "s-1-r1", Title: "rm", Options: []service.Option{
			{ID: "allow", Name: "Allow once", Kind: "allow_once"},
		}}},
	}
	r := handle(t, b, `{"jsonrpc":"2.0","id":1,"method":"session.list"}`)
	if want := `{"sessions":[{"session":"s-1","folder":"/work","state":"ready","lastSeq":2}]}`; string(r.Result) != want {
		t.Errorf("session.list returned %s, want %s", r.Result, want)
	}
	r = handle(t, b, `{"jsonrpc":"2.0","id":1,"method":"approvals.list"}`)
	if want := `{"approvals":[{"session":"s-1","request":"s-1-r1","title":"rm","options":[{"id":"allow","name":"Allow once","kind":"allow_once"}]}]}`; string(r.Result) != want {
		t.Errorf("approvals.list returned %s, want %s", r.Result, want)
	}
}

func TestTheServicesOwnErrorsKeepTheirCodeAndMessage(t *testing.T) {
	b := &fakeBackend{err: &service.Error{Code: service.CodeNoSession, Message: "No session has the identifier s-9."}}
	r := handle(t, b, `{"jsonrpc":"2.0","id":1,"method":"session.prompt","params":{"session":"s-9","text":"hi"}}`)
	assertError(t, r, -32001, "No session has the identifier s-9.")
	r = handle(t, b, `{"jsonrpc":"2.0","id":1,"method":"session.subscribe","params":{"session":"s-9","after":0}}`)
	assertError(t, r, -32001, "No session has the identifier s-9.")
}

func TestANotificationGetsNoResponse(t *testing.T) {
	b := &fakeBackend{}
	s := NewServer(b, Options{Version: "1.2.3"})
	o := service.NewOutbox()
	s.handle(context.Background(), o, []byte(`{"jsonrpc":"2.0","method":"session.cancel","params":{"session":"s-1"}}`))
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if data, err := o.Next(ctx); err == nil {
		t.Errorf("a notification got the response %s, want none", data)
	}
}
