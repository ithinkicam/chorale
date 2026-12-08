package acpclient_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/acpclient"
	"github.com/ithinkicam/chorale/internal/fakeagent"
)

const waitLimit = 5 * time.Second

type handler struct {
	mu       sync.Mutex
	updates  []acpclient.Update
	skipped  []string
	answer   func(acpclient.Permission) (string, bool)
	requests chan acpclient.Permission
}

func (h *handler) Update(u acpclient.Update) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.updates = append(h.updates, u)
}

func (h *handler) Skipped(kind string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.skipped = append(h.skipped, kind)
}

func (h *handler) RequestPermission(_ context.Context, p acpclient.Permission) (string, bool) {
	if h.requests != nil {
		h.requests <- p
	}
	if h.answer == nil {
		return "", true
	}
	return h.answer(p)
}

func (h *handler) seen() ([]acpclient.Update, []string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	return slices.Clone(h.updates), slices.Clone(h.skipped)
}

type agent struct {
	record string
	folder string
	h      *handler
	in     io.Writer
	out    io.Reader
	exited chan int
}

func startAgent(t *testing.T, scriptJSON string) *agent {
	t.Helper()
	dir := t.TempDir()
	record := filepath.Join(dir, "record")
	var fields map[string]json.RawMessage
	if err := json.Unmarshal([]byte(scriptJSON), &fields); err != nil {
		t.Fatalf("test script is not JSON: %v", err)
	}
	recordJSON, err := json.Marshal(record)
	if err != nil {
		t.Fatalf("encoding the record path: %v", err)
	}
	fields["record"] = recordJSON
	data, err := json.Marshal(fields)
	if err != nil {
		t.Fatalf("encoding the test script: %v", err)
	}
	script, err := fakeagent.ParseScript(data)
	if err != nil {
		t.Fatalf("ParseScript returned %v, want no error", err)
	}

	toAgentR, toAgentW := io.Pipe()
	toClientR, toClientW := io.Pipe()
	closePipes := func() {
		_ = toAgentR.Close()  // closing an io.Pipe end never fails
		_ = toClientW.Close() // closing an io.Pipe end never fails
	}
	t.Cleanup(closePipes)
	a := &agent{record: record, folder: dir, h: &handler{}, in: toAgentW, out: toClientR, exited: make(chan int, 1)}
	opts := fakeagent.Options{
		Stderr: io.Discard,
		Exit: func(code int) {
			a.exited <- code
			closePipes()
		},
	}
	go func() { _ = fakeagent.Serve(script, toAgentR, toClientW, opts) }() // Serve ends when the pipes close
	return a
}

func (a *agent) connect(t *testing.T) (*acpclient.Client, acpclient.Info) {
	t.Helper()
	c, info, err := acpclient.Connect(testContext(t), a.in, a.out, a.h, a.folder)
	if err != nil {
		t.Fatalf("Connect returned %v, want no error", err)
	}
	return c, info
}

func (a *agent) readRecord(t *testing.T) *fakeagent.Record {
	t.Helper()
	rec, err := fakeagent.ReadRecord(a.record)
	if err != nil {
		t.Fatalf("ReadRecord returned %v, want no error", err)
	}
	return rec
}

func testContext(t *testing.T) context.Context {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), waitLimit)
	t.Cleanup(cancel)
	return ctx
}

func TestConnectInitialisesOfferingNoCapability(t *testing.T) {
	a := startAgent(t, `{}`)
	a.connect(t)

	initialize := a.readRecord(t).Received("initialize")
	if len(initialize) != 1 {
		t.Fatalf("the agent received %d initialize requests, want 1", len(initialize))
	}
	var params struct {
		ProtocolVersion    int             `json:"protocolVersion"`
		ClientCapabilities json.RawMessage `json:"clientCapabilities"`
		Meta               json.RawMessage `json:"_meta"`
	}
	if err := json.Unmarshal(initialize[0].Params, &params); err != nil {
		t.Fatalf("decoding initialize's parameters %s: %v", initialize[0].Params, err)
	}
	var capabilities map[string]json.RawMessage
	if err := json.Unmarshal(params.ClientCapabilities, &capabilities); err != nil {
		t.Fatalf("decoding the client capabilities %s: %v", params.ClientCapabilities, err)
	}
	if len(capabilities) != 2 || string(capabilities["auth"]) != "{}" || string(capabilities["fs"]) != "{}" {
		t.Errorf("the client capabilities are %s, want an empty auth and an empty fs and nothing else", params.ClientCapabilities)
	}
	if params.Meta != nil {
		t.Errorf("initialize carries _meta %s, want none", params.Meta)
	}
	if params.ProtocolVersion != 1 {
		t.Errorf("the protocol version is %d, want 1", params.ProtocolVersion)
	}
}

func TestConnectHandlesAMissingAgentInfo(t *testing.T) {
	a := startAgent(t, `{"session_id": "acp-9"}`)
	_, info := a.connect(t)

	if info.ACPSession != "acp-9" || info.AdapterVersion != "" {
		t.Errorf("the session info is %+v, want acp-9 with an empty adapter version", info)
	}
}

func TestConnectReportsTheAdapterVersion(t *testing.T) {
	a := startAgent(t, `{"agent_info": {"name": "claude-agent-acp", "version": "0.114.0"}}`)
	_, info := a.connect(t)

	if info.AdapterVersion != "0.114.0" {
		t.Errorf("the adapter version is %q, want %q", info.AdapterVersion, "0.114.0")
	}
}

func TestConnectStartsOneSessionInTheFolderWithAnEmptyServerList(t *testing.T) {
	a := startAgent(t, `{}`)
	a.connect(t)

	rec := a.readRecord(t)
	if got, want := rec.Methods(), []string{"initialize", "session/new", "session/set_mode"}; !slices.Equal(got, want) {
		t.Errorf("the agent received %q, want %q and nothing else, no authenticate", got, want)
	}
	var params struct {
		Cwd        string          `json:"cwd"`
		McpServers json.RawMessage `json:"mcpServers"`
	}
	if err := json.Unmarshal(rec.Received("session/new")[0].Params, &params); err != nil {
		t.Fatalf("decoding session/new's parameters: %v", err)
	}
	if string(params.McpServers) != "[]" {
		t.Errorf("mcpServers is %s, want []", params.McpServers)
	}
	if params.Cwd != a.folder {
		t.Errorf("cwd is %q, want %q", params.Cwd, a.folder)
	}
}

func TestConnectSetsTheModeToAutoOnce(t *testing.T) {
	a := startAgent(t, `{"session_id": "acp-1"}`)
	a.connect(t)

	modes := a.readRecord(t).Received("session/set_mode")
	if len(modes) != 1 {
		t.Fatalf("the agent received %d session/set_mode requests, want 1", len(modes))
	}
	var params struct {
		SessionID string `json:"sessionId"`
		ModeID    string `json:"modeId"`
	}
	if err := json.Unmarshal(modes[0].Params, &params); err != nil {
		t.Fatalf("decoding session/set_mode's parameters: %v", err)
	}
	if params.ModeID != "auto" || params.SessionID != "acp-1" {
		t.Errorf("session/set_mode asked for %+v, want auto in acp-1", params)
	}
}

func TestAuthenticationRequiredFromSessionNew(t *testing.T) {
	a := startAgent(t, `{"new_session": [{"error": {"code": -32000, "message": "Authentication required"}}]}`)

	_, _, err := acpclient.Connect(testContext(t), a.in, a.out, a.h, a.folder)
	var auth *acpclient.AuthRequiredError
	if !errors.As(err, &auth) {
		t.Fatalf("Connect returned %v, want an AuthRequiredError", err)
	}
	for _, want := range []string{"Claude Code needs you to log in", "in a terminal"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("Connect returned %q, want it to say %q", err, want)
		}
	}
	if got := a.readRecord(t).Received("authenticate"); len(got) != 0 {
		t.Errorf("the agent received %d authenticate requests, want none", len(got))
	}
}

func TestAnErrorFromSessionNew(t *testing.T) {
	a := startAgent(t, `{"new_session": [{"error": {"message": "Could not start"}}]}`)

	_, _, err := acpclient.Connect(testContext(t), a.in, a.out, a.h, a.folder)
	if err == nil || !strings.Contains(err.Error(), "Could not start") {
		t.Errorf("Connect returned %v, want an error including %q", err, "Could not start")
	}
}

func TestAnErrorFromSessionSetMode(t *testing.T) {
	a := startAgent(t, `{"set_mode": [{"error": {"message": "auto mode unavailable"}}]}`)

	_, _, err := acpclient.Connect(testContext(t), a.in, a.out, a.h, a.folder)
	if err == nil || !strings.Contains(err.Error(), "auto mode unavailable") {
		t.Errorf("Connect returned %v, want an error including %q", err, "auto mode unavailable")
	}
	if got := a.readRecord(t).Received("session/set_mode"); len(got) != 1 {
		t.Errorf("the agent received %d session/set_mode requests, want exactly 1", len(got))
	}
}

func TestAPromptSendsItsTextAndReportsRepliesAndThoughts(t *testing.T) {
	a := startAgent(t, `{"prompts": [{"steps": [
		{"thought": "Checking the tests"},
		{"reply": "Hello"},
		{"reply": ", "},
		{"reply": "Cami."}
	]}]}`)
	c, _ := a.connect(t)

	reason, err := c.Prompt(testContext(t), "Say hello")
	if err != nil {
		t.Fatalf("Prompt returned %v, want no error", err)
	}
	if reason != "finished" {
		t.Errorf("the turn ended %q, want %q", reason, "finished")
	}
	updates, _ := a.h.seen()
	want := []acpclient.Update{
		{Kind: acpclient.KindThought, Text: "Checking the tests"},
		{Kind: acpclient.KindReply, Text: "Hello"},
		{Kind: acpclient.KindReply, Text: ", "},
		{Kind: acpclient.KindReply, Text: "Cami."},
	}
	assertUpdates(t, updates, want)
	prompt := a.readRecord(t).Received("session/prompt")
	if len(prompt) != 1 || !strings.Contains(string(prompt[0].Params), `"text":"Say hello"`) {
		t.Errorf("the agent received %v, want one session/prompt with the text", prompt)
	}
}

func TestToolCallsKeepTheirTitleAndKind(t *testing.T) {
	a := startAgent(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Read go.mod", "kind": "read", "status": "pending"}},
		{"tool_update": {"id": "call_1", "status": "in_progress"}},
		{"tool_update": {"id": "call_1", "status": "completed"}},
		{"tool_call": {"id": "call_2", "title": "Something"}},
		{"tool_update": {"id": "call_2", "status": "failed"}}
	]}]}`)
	c, _ := a.connect(t)

	if _, err := c.Prompt(testContext(t), "go"); err != nil {
		t.Fatalf("Prompt returned %v, want no error", err)
	}
	updates, _ := a.h.seen()
	want := []acpclient.Update{
		{Kind: acpclient.KindToolCall, ToolCall: acpclient.ToolCall{ID: "call_1", Title: "Read go.mod", Kind: "read", Status: "pending"}},
		{Kind: acpclient.KindToolCall, ToolCall: acpclient.ToolCall{ID: "call_1", Title: "Read go.mod", Kind: "read", Status: "in progress"}},
		{Kind: acpclient.KindToolCall, ToolCall: acpclient.ToolCall{ID: "call_1", Title: "Read go.mod", Kind: "read", Status: "completed"}},
		{Kind: acpclient.KindToolCall, ToolCall: acpclient.ToolCall{ID: "call_2", Title: "Something", Kind: "other", Status: "pending"}},
		{Kind: acpclient.KindToolCall, ToolCall: acpclient.ToolCall{ID: "call_2", Title: "Something", Kind: "other", Status: "failed"}},
	}
	assertUpdates(t, updates, want)
}

func TestAPlanIsReportedInWords(t *testing.T) {
	a := startAgent(t, `{"prompts": [{"steps": [
		{"plan": [
			{"content": "Write the test", "priority": "high", "status": "in_progress"},
			{"content": "Make it pass", "priority": "medium", "status": "pending"},
			{"content": "Read the spec", "priority": "low", "status": "completed"}
		]}
	]}]}`)
	c, _ := a.connect(t)

	if _, err := c.Prompt(testContext(t), "go"); err != nil {
		t.Fatalf("Prompt returned %v, want no error", err)
	}
	updates, _ := a.h.seen()
	want := []acpclient.Update{{Kind: acpclient.KindPlan, Plan: []acpclient.PlanEntry{
		{Text: "Write the test", Status: "in progress"},
		{Text: "Make it pass", Status: "pending"},
		{Text: "Read the spec", Status: "completed"},
	}}}
	assertUpdates(t, updates, want)
}

func TestEachStopReasonIsReportedInWords(t *testing.T) {
	for stop, want := range map[string]string{
		"end_turn":          "finished",
		"max_tokens":        "hit the token limit",
		"max_turn_requests": "hit the turn limit",
		"refusal":           "refused",
		"cancelled":         "cancelled",
	} {
		t.Run(stop, func(t *testing.T) {
			a := startAgent(t, `{"prompts": [{"steps": [{"stop": "`+stop+`"}]}]}`)
			c, _ := a.connect(t)

			reason, err := c.Prompt(testContext(t), "go")
			if err != nil {
				t.Fatalf("Prompt returned %v, want no error", err)
			}
			if reason != want {
				t.Errorf("the turn ended %q, want %q", reason, want)
			}
		})
	}
}

func TestAPromptAnsweredWithAnErrorIsARemoteError(t *testing.T) {
	a := startAgent(t, `{"prompts": [{"steps": [{"error": {"message": "Usage limit reached"}}]}]}`)
	c, _ := a.connect(t)

	_, err := c.Prompt(testContext(t), "go")
	var remote *acpclient.RemoteError
	if !errors.As(err, &remote) {
		t.Fatalf("Prompt returned %v, want a RemoteError", err)
	}
	if remote.Message != "Usage limit reached" {
		t.Errorf("the remote error says %q, want %q", remote.Message, "Usage limit reached")
	}
}

func TestAPromptCutOffByTheAgentExitingIsNotARemoteError(t *testing.T) {
	a := startAgent(t, `{"prompts": [{"steps": [{"exit": 3}]}]}`)
	c, _ := a.connect(t)

	_, err := c.Prompt(testContext(t), "go")
	if err == nil {
		t.Fatal("Prompt returned no error after the agent exited, want one")
	}
	var remote *acpclient.RemoteError
	if errors.As(err, &remote) {
		t.Errorf("Prompt returned the RemoteError %v, want a transport error", err)
	}
}

func TestAnUnknownUpdateKindIsLeftOutAndCounted(t *testing.T) {
	a := startAgent(t, `{"prompts": [{"steps": [
		{"update": {"sessionUpdate": "available_commands_update", "availableCommands": []}},
		{"reply": "after"}
	]}]}`)
	c, _ := a.connect(t)

	if _, err := c.Prompt(testContext(t), "go"); err != nil {
		t.Fatalf("Prompt returned %v, want no error", err)
	}
	updates, skipped := a.h.seen()
	assertUpdates(t, updates, []acpclient.Update{{Kind: acpclient.KindReply, Text: "after"}})
	if !slices.Equal(skipped, []string{"available_commands_update"}) {
		t.Errorf("skipped %q, want the one available_commands_update", skipped)
	}
}

func TestAPermissionRequestIsPassedOnAndAnswered(t *testing.T) {
	a := startAgent(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "call_1", "title": "go test ./...", "kind": "execute", "options": [
			{"id": "allow", "name": "Allow once", "kind": "allow_once"},
			{"id": "reject", "name": "Reject", "kind": "reject_once"}
		]}}
	]}]}`)
	a.h.requests = make(chan acpclient.Permission, 1)
	a.h.answer = func(acpclient.Permission) (string, bool) { return "allow", false }
	c, _ := a.connect(t)

	if _, err := c.Prompt(testContext(t), "go"); err != nil {
		t.Fatalf("Prompt returned %v, want no error", err)
	}
	p := <-a.h.requests
	want := acpclient.Permission{
		ToolCall: "call_1",
		Title:    "go test ./...",
		Options: []acpclient.Option{
			{ID: "allow", Name: "Allow once", Kind: "allow_once"},
			{ID: "reject", Name: "Reject", Kind: "reject_once"},
		},
	}
	if p.ToolCall != want.ToolCall || p.Title != want.Title || !slices.Equal(p.Options, want.Options) {
		t.Errorf("the permission request is %+v, want %+v", p, want)
	}
	answers := a.readRecord(t).Responses()
	if len(answers) != 1 || !strings.Contains(string(answers[0].Result), `"optionId":"allow"`) || !strings.Contains(string(answers[0].Result), `"selected"`) {
		t.Errorf("the agent's recorded answers are %v, want the selected option allow", answers)
	}
}

func TestACancelledPermissionRequestIsAnsweredCancelled(t *testing.T) {
	a := startAgent(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "call_1", "title": "rm", "options": [{"id": "allow", "name": "Allow once", "kind": "allow_once"}]}}
	]}]}`)
	c, _ := a.connect(t)

	if _, err := c.Prompt(testContext(t), "go"); err != nil {
		t.Fatalf("Prompt returned %v, want no error", err)
	}
	answers := a.readRecord(t).Responses()
	if len(answers) != 1 || !strings.Contains(string(answers[0].Result), `"cancelled"`) {
		t.Errorf("the agent's recorded answers are %v, want the cancelled outcome", answers)
	}
}

func TestCancelSendsSessionCancel(t *testing.T) {
	a := startAgent(t, `{"session_id": "acp-1", "prompts": [{"steps": [{"reply": "a"}, {"pause": "30s"}]}]}`)
	c, _ := a.connect(t)

	done := make(chan string, 1)
	go func() {
		reason, _ := c.Prompt(context.Background(), "go") // the reason is checked below
		done <- reason
	}()
	deadline := time.Now().Add(waitLimit)
	for {
		if updates, _ := a.h.seen(); len(updates) > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the agent never replied")
		}
		time.Sleep(time.Millisecond)
	}
	if err := c.Cancel(testContext(t)); err != nil {
		t.Fatalf("Cancel returned %v, want no error", err)
	}
	select {
	case reason := <-done:
		if reason != "cancelled" {
			t.Errorf("the turn ended %q, want %q", reason, "cancelled")
		}
	case <-time.After(waitLimit):
		t.Fatal("the turn never ended after cancelling")
	}
	cancels := a.readRecord(t).Received("session/cancel")
	if len(cancels) != 1 || !strings.Contains(string(cancels[0].Params), `"sessionId":"acp-1"`) {
		t.Errorf("the agent received %v, want one session/cancel for acp-1", cancels)
	}
}

func assertUpdates(t *testing.T, got, want []acpclient.Update) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("updates are %+v, want %+v", got, want)
	}
	for i := range want {
		g, w := got[i], want[i]
		if g.Kind != w.Kind || g.Text != w.Text || g.ToolCall != w.ToolCall || !slices.Equal(g.Plan, w.Plan) {
			t.Errorf("update %d is %+v, want %+v", i, g, w)
		}
	}
}

type breakableWriter struct {
	mu     sync.Mutex
	w      io.Writer
	broken error
}

func (b *breakableWriter) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.broken != nil {
		return 0, b.broken
	}
	return b.w.Write(p)
}

func (b *breakableWriter) breakWith(err error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.broken = err
}

func TestAPromptThatCantBeSentIsNotARemoteError(t *testing.T) {
	a := startAgent(t, `{"prompts": [{"steps": [{"reply": "never sent"}]}]}`)
	w := &breakableWriter{w: a.in}
	c, _, err := acpclient.Connect(testContext(t), w, a.out, a.h, a.folder)
	if err != nil {
		t.Fatalf("Connect returned %v, want no error", err)
	}
	w.breakWith(syscall.EPIPE)

	_, err = c.Prompt(testContext(t), "go")
	if err == nil {
		t.Fatal("Prompt returned no error after its request couldn't be written, want one")
	}
	var remote *acpclient.RemoteError
	if errors.As(err, &remote) {
		t.Errorf("Prompt returned the RemoteError %v, want a transport error", err)
	}
}

func TestToolCallContentIsReportedWithWhetherItChanged(t *testing.T) {
	a := startAgent(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Mixed", "content": [
			{"type": "diff", "path": "/p/a.txt", "newText": "new"},
			{"type": "content", "content": {"type": "text", "text": "hello"}},
			{"type": "content", "content": {"type": "image", "data": "aGk=", "mimeType": "image/png"}},
			{"type": "content", "content": {"type": "audio", "data": "aGk=", "mimeType": "audio/wav"}},
			{"type": "content", "content": {"type": "resource_link", "name": "n", "uri": "file:///n"}},
			{"type": "content", "content": {"type": "resource", "resource": {"uri": "file:///r", "text": "r"}}},
			{"type": "terminal", "terminalId": "t1"},
			{"type": "session", "sessionId": "s2"}
		]}},
		{"tool_update": {"id": "call_1", "status": "in_progress"}},
		{"tool_update": {"id": "call_1", "content": []}},
		{"tool_update": {"id": "call_1", "content": [{"type": "content", "content": {"type": "text", "text": "later"}}]}}
	]}]}`)
	c, _ := a.connect(t)

	if _, err := c.Prompt(testContext(t), "go"); err != nil {
		t.Fatalf("Prompt returned %v, want no error", err)
	}
	updates, _ := a.h.seen()
	if len(updates) != 4 {
		t.Fatalf("received %d updates, want 4: %+v", len(updates), updates)
	}
	types := func(u acpclient.Update) []string {
		var got []string
		for _, item := range u.Content {
			got = append(got, item.Type+" "+item.ContentType)
		}
		return got
	}
	want := []string{"diff ", "text ", "other image", "other audio", "other resource_link", "other resource", "other terminal", "other session"}
	if got := types(updates[0]); !slices.Equal(got, want) || !updates[0].ContentChanged {
		t.Errorf("the tool call's content is %q, changed %v, want %q, changed", got, updates[0].ContentChanged, want)
	}
	if got := types(updates[1]); !slices.Equal(got, want) || updates[1].ContentChanged {
		t.Errorf("a status update's content is %q, changed %v, want the same %q, unchanged", got, updates[1].ContentChanged, want)
	}
	if got := types(updates[2]); len(got) != 0 || !updates[2].ContentChanged {
		t.Errorf("an update with an empty list has content %q, changed %v, want none, changed", got, updates[2].ContentChanged)
	}
	if got := types(updates[3]); !slices.Equal(got, []string{"text "}) || !updates[3].ContentChanged || updates[3].Content[0].Text != "later" {
		t.Errorf("an update with a text has content %q, changed %v, want the text later, changed", got, updates[3].ContentChanged)
	}
}

func TestAFinishedToolCallKeepsItsTitleButNotItsContent(t *testing.T) {
	for _, status := range []string{"completed", "failed"} {
		t.Run(status, func(t *testing.T) {
			a := startAgent(t, `{"prompts": [{"steps": [
				{"tool_call": {"id": "call_1", "title": "Read go.mod", "kind": "read", "content": [
					{"type": "content", "content": {"type": "text", "text": "module chorale"}}
				]}},
				{"tool_update": {"id": "call_1", "status": "`+status+`"}},
				{"tool_update": {"id": "call_1", "content": [{"type": "content", "content": {"type": "text", "text": "late"}}]}},
				{"permission": {"tool_call": "call_1", "title": "Read go.mod", "options": [{"id": "allow", "name": "Allow once", "kind": "allow_once"}]}}
			]}]}`)
			a.h.requests = make(chan acpclient.Permission, 1)
			a.h.answer = func(acpclient.Permission) (string, bool) { return "allow", false }
			c, _ := a.connect(t)

			if _, err := c.Prompt(testContext(t), "go"); err != nil {
				t.Fatalf("Prompt returned %v, want no error", err)
			}
			updates, _ := a.h.seen()
			if len(updates) != 3 {
				t.Fatalf("received %d updates, want 3: %+v", len(updates), updates)
			}
			if u := updates[1]; len(u.Content) != 1 || u.Content[0].Text != "module chorale" || u.ContentChanged || u.ToolCall.Title != "Read go.mod" {
				t.Errorf("the update that finished the tool call is %+v, want its content and title still carried", u)
			}
			if u := updates[2]; len(u.Content) != 1 || u.Content[0].Text != "late" || !u.ContentChanged || u.ToolCall.Title != "Read go.mod" || u.ToolCall.Kind != "read" {
				t.Errorf("the update after it is %+v, want the new content with the title and kind kept", u)
			}
			if p := <-a.h.requests; len(p.Content) != 0 {
				t.Errorf("a request for the finished tool call carries %+v, want no content", p.Content)
			}
		})
	}
}

func TestAToolCallsDiffIsCutAsItArrives(t *testing.T) {
	big, err := json.Marshal(strings.Repeat("x", 200000))
	if err != nil {
		t.Fatalf("encoding the text: %v", err)
	}
	a := startAgent(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Write", "kind": "edit", "content": [
			{"type": "diff", "path": "/p/a.txt", "newText": `+string(big)+`}
		]}}
	]}]}`)
	c, _ := a.connect(t)

	if _, err := c.Prompt(testContext(t), "go"); err != nil {
		t.Fatalf("Prompt returned %v, want no error", err)
	}
	updates, _ := a.h.seen()
	if len(updates) != 1 || len(updates[0].Content) != 1 {
		t.Fatalf("received %+v, want one update with one item", updates)
	}
	if d := updates[0].Content[0]; !d.Cut || len(d.NewText) > 65536 {
		t.Errorf("the diff is cut %v with %d bytes of new text, want cut to at most 65,536", d.Cut, len(d.NewText))
	}
}
