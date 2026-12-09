package fakeagent_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	acp "github.com/coder/acp-go-sdk"

	"github.com/ithinkicam/chorale/internal/fakeagent"
)

const waitLimit = 5 * time.Second

func TestOnePromptOnePermissionAndOneExitOverPipes(t *testing.T) {
	t.Setenv("FAKEAGENT_TEST_MARK", "pipes")
	h := startAgent(t, `{
		"agent_info": {"name": "fake-agent", "version": "0.0.1"},
		"prompts": [{"steps": [
			{"reply": "Hello"},
			{"permission": {"tool_call": "call_1", "title": "go test ./...", "kind": "execute", "options": [
				{"id": "allow", "name": "Allow once", "kind": "allow_once"},
				{"id": "reject", "name": "Reject", "kind": "reject_once"}
			]}},
			{"reply": "Done"},
			{"exit": 3}
		]}]
	}`)

	ctx := h.ctx(t)
	init, err := h.client.Initialize(ctx, acp.InitializeRequest{
		ProtocolVersion:    acp.ProtocolVersionNumber,
		ClientCapabilities: acp.ClientCapabilities{},
	})
	if err != nil {
		t.Fatalf("initialize returned %v, want no error", err)
	}
	if init.AgentInfo == nil || init.AgentInfo.Name != "fake-agent" || init.AgentInfo.Version != "0.0.1" {
		t.Errorf("agent info is %+v, want fake-agent 0.0.1", init.AgentInfo)
	}
	session := h.newSession(t)
	if session != fakeagent.DefaultSessionID {
		t.Errorf("session ID is %q, want %q", session, fakeagent.DefaultSessionID)
	}

	promptErr := make(chan error, 1)
	go func() {
		_, err := h.client.Prompt(context.Background(), acp.PromptRequest{
			SessionId: acp.SessionId(session),
			Prompt:    []acp.ContentBlock{acp.TextBlock("Say hello")},
		})
		promptErr <- err
	}()

	req := h.peer.nextPermission(t)
	if got := req.params.ToolCall.ToolCallId; got != "call_1" {
		t.Errorf("permission tool call is %q, want %q", got, "call_1")
	}
	if got, _ := req.params.ToolCall.Title.Value(); got != "go test ./..." {
		t.Errorf("permission title is %q, want %q", got, "go test ./...")
	}
	if got, _ := req.params.ToolCall.Kind.Value(); got != acp.ToolKindExecute {
		t.Errorf("permission kind is %q, want %q", got, acp.ToolKindExecute)
	}
	wantOptions := []acp.PermissionOption{
		{OptionId: "allow", Name: "Allow once", Kind: acp.PermissionOptionKindAllowOnce},
		{OptionId: "reject", Name: "Reject", Kind: acp.PermissionOptionKindRejectOnce},
	}
	if len(req.params.Options) != len(wantOptions) {
		t.Fatalf("permission options are %+v, want %+v", req.params.Options, wantOptions)
	}
	for i, want := range wantOptions {
		got := req.params.Options[i]
		if got.OptionId != want.OptionId || got.Name != want.Name || got.Kind != want.Kind {
			t.Errorf("permission option %d is %+v, want %+v", i, got, want)
		}
	}
	req.answer <- acp.NewRequestPermissionOutcomeSelected("allow")

	if code := h.waitExit(t); code != 3 {
		t.Errorf("exit code is %d, want 3", code)
	}
	select {
	case err := <-promptErr:
		if err == nil {
			t.Error("prompt returned no error after the agent exited, want one")
		}
	case <-time.After(waitLimit):
		t.Fatal("prompt did not return after the agent exited")
	}
	h.waitServe(t)

	h.peer.waitReplies(t, 2)
	if got, want := h.peer.replies(), []string{"Hello", "Done"}; !equalStrings(got, want) {
		t.Errorf("replies are %q, want %q", got, want)
	}

	rec, err := fakeagent.ReadRecord(h.record)
	if err != nil {
		t.Fatalf("ReadRecord returned %v, want no error", err)
	}
	if rec.PID != os.Getpid() {
		t.Errorf("recorded process ID is %d, want %d", rec.PID, os.Getpid())
	}
	wd, err := os.Getwd()
	if err != nil {
		t.Fatalf("getting working folder: %v", err)
	}
	if rec.Dir != wd {
		t.Errorf("recorded working folder is %q, want %q", rec.Dir, wd)
	}
	if got := rec.Env["FAKEAGENT_TEST_MARK"]; got != "pipes" {
		t.Errorf("recorded FAKEAGENT_TEST_MARK is %q, want %q", got, "pipes")
	}
	if got, want := rec.Methods(), []string{"initialize", "session/new", "session/prompt"}; !equalStrings(got, want) {
		t.Errorf("recorded requests are %q, want %q", got, want)
	}
	prompt := rec.Received("session/prompt")
	if len(prompt) != 1 || !strings.Contains(string(prompt[0].Params), "Say hello") {
		t.Errorf("recorded session/prompt is %v, want one holding %q", prompt, "Say hello")
	}
	answers := rec.Responses()
	if len(answers) != 1 {
		t.Fatalf("recorded %d responses from the client, want 1", len(answers))
	}
	var outcome acp.RequestPermissionResponse
	if err := json.Unmarshal(answers[0].Result, &outcome); err != nil {
		t.Fatalf("decoding the recorded permission answer %s: %v", answers[0].Result, err)
	}
	if outcome.Outcome.Selected == nil || outcome.Outcome.Selected.OptionId != "allow" {
		t.Errorf("recorded permission outcome is %s, want option %q", answers[0].Result, "allow")
	}
	for _, m := range rec.Messages {
		if !json.Valid(m.Raw) {
			t.Errorf("recorded message %q is not one JSON value", m.Raw)
		}
	}
}

func TestThoughtsToolCallsAndPlansAreSent(t *testing.T) {
	h := startAgent(t, `{"prompts": [{"steps": [
		{"thought": "Checking the tests"},
		{"tool_call": {"id": "call_1", "title": "Read go.mod", "kind": "read", "status": "pending"}},
		{"tool_update": {"id": "call_1", "status": "completed"}},
		{"tool_call": {"id": "call_2", "title": "Something"}},
		{"plan": [
			{"content": "Write the test", "priority": "high", "status": "in_progress"},
			{"content": "Make it pass", "priority": "medium", "status": "pending"}
		]},
		{"stop": "max_tokens"}
	]}]}`)
	session := h.ready(t)

	resp := h.prompt(t, session)
	if resp.StopReason != acp.StopReasonMaxTokens {
		t.Errorf("stop reason is %q, want %q", resp.StopReason, acp.StopReasonMaxTokens)
	}

	updates := h.peer.updates()
	if len(updates) != 5 {
		t.Fatalf("received %d updates, want 5: %+v", len(updates), updates)
	}
	if u := updates[0].AgentThoughtChunk; u == nil || u.Content.Text == nil || u.Content.Text.Text != "Checking the tests" {
		t.Errorf("first update is %+v, want the thought %q", updates[0], "Checking the tests")
	}
	if u := updates[1].ToolCall; u == nil || u.ToolCallId != "call_1" || u.Title != "Read go.mod" || u.Kind != acp.ToolKindRead || u.Status != acp.ToolCallStatusPending {
		t.Errorf("second update is %+v, want tool call call_1 %q, read, pending", updates[1].ToolCall, "Read go.mod")
	}
	if u := updates[2].ToolCallUpdate; u == nil {
		t.Errorf("third update is %+v, want a tool call update", updates[2])
	} else {
		if u.ToolCallId != "call_1" {
			t.Errorf("tool call update is for %q, want %q", u.ToolCallId, "call_1")
		}
		if got, _ := u.Status.Value(); got != acp.ToolCallStatusCompleted {
			t.Errorf("tool call update status is %q, want %q", got, acp.ToolCallStatusCompleted)
		}
		if !u.Title.IsUnset() || !u.Kind.IsUnset() {
			t.Errorf("tool call update has title %+v and kind %+v, want both left out", u.Title, u.Kind)
		}
	}
	if u := updates[3].ToolCall; u == nil || u.ToolCallId != "call_2" || u.Kind != "" {
		t.Errorf("fourth update is %+v, want tool call call_2 with no kind", updates[3].ToolCall)
	}
	if u := updates[4].Plan; u == nil {
		t.Errorf("fifth update is %+v, want a plan", updates[4])
	} else {
		want := []acp.PlanEntry{
			{Content: "Write the test", Priority: acp.PlanEntryPriorityHigh, Status: acp.PlanEntryStatusInProgress},
			{Content: "Make it pass", Priority: acp.PlanEntryPriorityMedium, Status: acp.PlanEntryStatusPending},
		}
		if len(u.Entries) != len(want) {
			t.Fatalf("plan entries are %+v, want %+v", u.Entries, want)
		}
		for i := range want {
			got := u.Entries[i]
			if got.Content != want[i].Content || got.Priority != want[i].Priority || got.Status != want[i].Status {
				t.Errorf("plan entry %d is %+v, want %+v", i, got, want[i])
			}
		}
	}
}

func TestARawUpdateIsSentAsWritten(t *testing.T) {
	h := startAgent(t, `{"prompts": [{"steps": [
		{"update": {"sessionUpdate": "available_commands_update", "availableCommands": []}}
	]}]}`)
	session := h.ready(t)
	h.prompt(t, session)

	updates := h.peer.updates()
	if len(updates) != 1 || updates[0].AvailableCommandsUpdate == nil {
		t.Errorf("updates are %+v, want one available commands update", updates)
	}
}

func TestAPromptAnsweredWithAnError(t *testing.T) {
	h := startAgent(t, `{"prompts": [{"steps": [{"error": {"message": "Usage limit reached"}}]}]}`)
	session := h.ready(t)

	_, err := h.client.Prompt(h.ctx(t), acp.PromptRequest{
		SessionId: acp.SessionId(session),
		Prompt:    []acp.ContentBlock{acp.TextBlock("go")},
	})
	assertRequestError(t, err, -32603, "Usage limit reached")
}

func TestNewSessionAnsweredWithAnError(t *testing.T) {
	h := startAgent(t, `{"new_session": [{"error": {"code": -32000, "message": "Authentication required"}}]}`)
	h.initialize(t)

	_, err := h.client.NewSession(h.ctx(t), acp.NewSessionRequest{Cwd: t.TempDir(), McpServers: []acp.McpServer{}})
	assertRequestError(t, err, -32000, "Authentication required")
}

func TestSetModeAnsweredWithAnError(t *testing.T) {
	h := startAgent(t, `{"set_mode": [{"error": {"message": "auto mode unavailable"}}]}`)
	h.initialize(t)
	session := h.newSession(t)

	_, err := h.client.SetSessionMode(h.ctx(t), acp.SetSessionModeRequest{SessionId: acp.SessionId(session), ModeId: "auto"})
	assertRequestError(t, err, -32603, "auto mode unavailable")
}

func TestSetModeIsAnsweredByDefault(t *testing.T) {
	h := startAgent(t, `{}`)
	h.initialize(t)
	session := h.newSession(t)

	if _, err := h.client.SetSessionMode(h.ctx(t), acp.SetSessionModeRequest{SessionId: acp.SessionId(session), ModeId: "auto"}); err != nil {
		t.Errorf("set_mode returned %v, want no error", err)
	}
}

func TestAnIgnoredInitializeIsNeverAnswered(t *testing.T) {
	h := startAgent(t, `{"initialize": [{"ignore": {}}]}`)

	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	_, err := h.client.Initialize(ctx, acp.InitializeRequest{ProtocolVersion: acp.ProtocolVersionNumber})
	if err == nil {
		t.Fatal("ignored initialize returned no error, want the caller's deadline")
	}
	if ctx.Err() == nil {
		t.Errorf("initialize returned %v before the caller's deadline, want no answer at all", err)
	}
}

func TestPromptsPastTheEndFollowTheLastEntry(t *testing.T) {
	h := startAgent(t, `{"prompts": [{"steps": [{"reply": "first"}]}, {"steps": [{"reply": "again"}]}]}`)
	session := h.ready(t)

	for range 3 {
		if resp := h.prompt(t, session); resp.StopReason != acp.StopReasonEndTurn {
			t.Errorf("stop reason is %q, want %q", resp.StopReason, acp.StopReasonEndTurn)
		}
	}
	if got, want := h.peer.replies(), []string{"first", "again", "again"}; !equalStrings(got, want) {
		t.Errorf("replies are %q, want %q", got, want)
	}
}

func TestAScriptWithNoPromptsEndsEachTurn(t *testing.T) {
	h := startAgent(t, `{}`)
	session := h.ready(t)

	if resp := h.prompt(t, session); resp.StopReason != acp.StopReasonEndTurn {
		t.Errorf("stop reason is %q, want %q", resp.StopReason, acp.StopReasonEndTurn)
	}
}

func TestCancellingWhileAPermissionWaits(t *testing.T) {
	h := startAgent(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "call_1", "title": "rm -rf build", "options": [{"id": "allow", "name": "Allow once", "kind": "allow_once"}]}},
		{"reply": "after"}
	]}]}`)
	session := h.ready(t)

	result := h.promptAsync(session, "go")
	req := h.peer.nextPermission(t)
	if err := h.client.Cancel(h.ctx(t), acp.CancelNotification{SessionId: acp.SessionId(session)}); err != nil {
		t.Fatalf("cancel returned %v, want no error", err)
	}
	req.answer <- acp.NewRequestPermissionOutcomeCancelled()

	resp := result.wait(t)
	if resp.StopReason != acp.StopReasonCancelled {
		t.Errorf("stop reason is %q, want %q", resp.StopReason, acp.StopReasonCancelled)
	}
	if got := h.peer.replies(); len(got) != 0 {
		t.Errorf("replies are %q, want none after cancelling", got)
	}
	rec := h.readRecord(t)
	if got := len(rec.Received("session/cancel")); got != 1 {
		t.Errorf("recorded %d session/cancel messages, want 1", got)
	}
}

func TestCancellingRunsTheOnCancelSteps(t *testing.T) {
	h := startAgent(t, `{"prompts": [{
		"steps": [{"reply": "a"}, {"pause": "30s"}, {"reply": "never"}],
		"on_cancel": [{"permission": {"tool_call": "call_9", "title": "one more", "options": [{"id": "allow", "name": "Allow once", "kind": "allow_once"}]}}]
	}]}`)
	session := h.ready(t)

	result := h.promptAsync(session, "go")
	h.peer.waitReplies(t, 1)
	if err := h.client.Cancel(h.ctx(t), acp.CancelNotification{SessionId: acp.SessionId(session)}); err != nil {
		t.Fatalf("cancel returned %v, want no error", err)
	}
	req := h.peer.nextPermission(t)
	if req.params.ToolCall.ToolCallId != "call_9" {
		t.Errorf("permission after cancelling is for %q, want %q", req.params.ToolCall.ToolCallId, "call_9")
	}
	req.answer <- acp.NewRequestPermissionOutcomeCancelled()

	resp := result.wait(t)
	if resp.StopReason != acp.StopReasonCancelled {
		t.Errorf("stop reason is %q, want %q", resp.StopReason, acp.StopReasonCancelled)
	}
	if got, want := h.peer.replies(), []string{"a"}; !equalStrings(got, want) {
		t.Errorf("replies are %q, want %q", got, want)
	}
}

func TestStandardErrorIsWritten(t *testing.T) {
	h := startAgent(t, `{"prompts": [{"steps": [{"stderr": "adapter going down"}]}]}`)
	session := h.ready(t)
	h.prompt(t, session)

	if got := h.stderr.String(); got != "adapter going down\n" {
		t.Errorf("standard error is %q, want %q", got, "adapter going down\n")
	}
}

func TestAPauseWaits(t *testing.T) {
	h := startAgent(t, `{"prompts": [{"steps": [{"pause": "200ms"}]}]}`)
	session := h.ready(t)

	start := time.Now()
	h.prompt(t, session)
	if elapsed := time.Since(start); elapsed < 200*time.Millisecond {
		t.Errorf("prompt took %v, want at least 200ms", elapsed)
	}
}

func TestAnExitDuringInitialize(t *testing.T) {
	h := startAgent(t, `{"initialize": [{"exit": 7}]}`)

	_, err := h.client.Initialize(h.ctx(t), acp.InitializeRequest{ProtocolVersion: acp.ProtocolVersionNumber})
	if code := h.waitExit(t); code != 7 {
		t.Errorf("exit code is %d, want 7", code)
	}
	if err == nil {
		t.Error("initialize returned no error after the agent exited, want one")
	}
	h.waitServe(t)
}

func TestTheRecordFolderIsPrivate(t *testing.T) {
	h := startAgent(t, `{}`)
	h.initialize(t)

	info, err := os.Stat(h.record)
	if err != nil {
		t.Fatalf("reading the record folder: %v", err)
	}
	if got := info.Mode().Perm(); got != 0o700 {
		t.Errorf("record folder permissions are %v, want 0700", got)
	}
}

func TestServeRefusesAChildWithoutAnExecutable(t *testing.T) {
	h := startAgent(t, `{"prompts": [{"steps": [{"child_ignoring_term": {}}]}]}`)
	session := h.ready(t)

	_, err := h.client.Prompt(h.ctx(t), acp.PromptRequest{
		SessionId: acp.SessionId(session),
		Prompt:    []acp.ContentBlock{acp.TextBlock("go")},
	})
	if err == nil {
		t.Error("a child step with no executable returned no error, want one")
	}
}

type harness struct {
	client *acp.ClientSideConnection
	peer   *testClient
	record string
	stderr *syncBuffer
	exits  chan int
	served chan error
}

func startAgent(t *testing.T, scriptJSON string) *harness {
	t.Helper()

	record := filepath.Join(t.TempDir(), "record")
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

	h := &harness{
		peer:   newTestClient(),
		record: record,
		stderr: &syncBuffer{},
		exits:  make(chan int, 1),
		served: make(chan error, 1),
	}
	opts := fakeagent.Options{
		Stderr: h.stderr,
		Exit: func(code int) {
			h.exits <- code
			closePipes()
		},
	}
	go func() { h.served <- fakeagent.Serve(script, toAgentR, toClientW, opts) }()
	h.client = acp.NewClientSideConnection(h.peer, toAgentW, toClientR)
	return h
}

func (h *harness) ctx(t *testing.T) context.Context {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), waitLimit)
	t.Cleanup(cancel)
	return ctx
}

func (h *harness) initialize(t *testing.T) {
	t.Helper()
	if _, err := h.client.Initialize(h.ctx(t), acp.InitializeRequest{ProtocolVersion: acp.ProtocolVersionNumber}); err != nil {
		t.Fatalf("initialize returned %v, want no error", err)
	}
}

func (h *harness) newSession(t *testing.T) string {
	t.Helper()
	resp, err := h.client.NewSession(h.ctx(t), acp.NewSessionRequest{Cwd: t.TempDir(), McpServers: []acp.McpServer{}})
	if err != nil {
		t.Fatalf("session/new returned %v, want no error", err)
	}
	return string(resp.SessionId)
}

func (h *harness) ready(t *testing.T) string {
	t.Helper()
	h.initialize(t)
	return h.newSession(t)
}

func (h *harness) prompt(t *testing.T, session string) acp.PromptResponse {
	t.Helper()
	resp, err := h.client.Prompt(h.ctx(t), acp.PromptRequest{
		SessionId: acp.SessionId(session),
		Prompt:    []acp.ContentBlock{acp.TextBlock("go")},
	})
	if err != nil {
		t.Fatalf("prompt returned %v, want no error", err)
	}
	return resp
}

type promptResult struct {
	resp chan acp.PromptResponse
	err  chan error
}

func (h *harness) promptAsync(session, text string) promptResult {
	r := promptResult{resp: make(chan acp.PromptResponse, 1), err: make(chan error, 1)}
	go func() {
		resp, err := h.client.Prompt(context.Background(), acp.PromptRequest{
			SessionId: acp.SessionId(session),
			Prompt:    []acp.ContentBlock{acp.TextBlock(text)},
		})
		r.resp <- resp
		r.err <- err
	}()
	return r
}

func (r promptResult) wait(t *testing.T) acp.PromptResponse {
	t.Helper()
	select {
	case resp := <-r.resp:
		if err := <-r.err; err != nil {
			t.Fatalf("prompt returned %v, want no error", err)
		}
		return resp
	case <-time.After(waitLimit):
		t.Fatal("prompt did not return")
		return acp.PromptResponse{}
	}
}

func (h *harness) waitExit(t *testing.T) int {
	t.Helper()
	select {
	case code := <-h.exits:
		return code
	case <-time.After(waitLimit):
		t.Fatal("the agent did not exit")
		return 0
	}
}

func (h *harness) waitServe(t *testing.T) {
	t.Helper()
	select {
	case err := <-h.served:
		if err != nil {
			t.Errorf("Serve returned %v, want no error", err)
		}
	case <-time.After(waitLimit):
		t.Fatal("Serve did not return after the connection closed")
	}
}

func (h *harness) readRecord(t *testing.T) *fakeagent.Record {
	t.Helper()
	rec, err := fakeagent.ReadRecord(h.record)
	if err != nil {
		t.Fatalf("ReadRecord returned %v, want no error", err)
	}
	return rec
}

type permissionCall struct {
	params acp.RequestPermissionRequest
	answer chan acp.RequestPermissionOutcome
}

type testClient struct {
	mu          sync.Mutex
	received    []acp.SessionUpdate
	changed     chan struct{}
	permissions chan permissionCall
}

func newTestClient() *testClient {
	return &testClient{
		changed:     make(chan struct{}, 1),
		permissions: make(chan permissionCall, 4),
	}
}

func (c *testClient) RequestPermission(ctx context.Context, p acp.RequestPermissionRequest) (acp.RequestPermissionResponse, error) {
	call := permissionCall{params: p, answer: make(chan acp.RequestPermissionOutcome, 1)}
	c.permissions <- call
	select {
	case outcome := <-call.answer:
		return acp.RequestPermissionResponse{Outcome: outcome}, nil
	case <-ctx.Done():
		return acp.RequestPermissionResponse{}, ctx.Err()
	}
}

func (c *testClient) SessionUpdate(_ context.Context, n acp.SessionNotification) error {
	c.mu.Lock()
	c.received = append(c.received, n.Update)
	c.mu.Unlock()
	select {
	case c.changed <- struct{}{}:
	default:
	}
	return nil
}

func (c *testClient) nextPermission(t *testing.T) permissionCall {
	t.Helper()
	select {
	case call := <-c.permissions:
		return call
	case <-time.After(waitLimit):
		t.Fatal("no permission request arrived")
		return permissionCall{}
	}
}

func (c *testClient) updates() []acp.SessionUpdate {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]acp.SessionUpdate(nil), c.received...)
}

func (c *testClient) replies() []string {
	var texts []string
	for _, u := range c.updates() {
		if u.AgentMessageChunk != nil && u.AgentMessageChunk.Content.Text != nil {
			texts = append(texts, u.AgentMessageChunk.Content.Text.Text)
		}
	}
	return texts
}

func (c *testClient) waitReplies(t *testing.T, n int) {
	t.Helper()
	deadline := time.After(waitLimit)
	for len(c.replies()) < n {
		select {
		case <-c.changed:
		case <-deadline:
			t.Fatalf("received %d replies, want %d", len(c.replies()), n)
		}
	}
}

func (c *testClient) CompleteElicitation(context.Context, acp.CompleteElicitationNotification) error {
	return nil
}

func (c *testClient) CreateElicitation(context.Context, acp.CreateElicitationRequest) (acp.CreateElicitationResponse, error) {
	return acp.CreateElicitationResponse{}, acp.NewMethodNotFound("elicitation/create")
}

func (c *testClient) ReadTextFile(context.Context, acp.ReadTextFileRequest) (acp.ReadTextFileResponse, error) {
	return acp.ReadTextFileResponse{}, acp.NewMethodNotFound("fs/read_text_file")
}

func (c *testClient) WriteTextFile(context.Context, acp.WriteTextFileRequest) (acp.WriteTextFileResponse, error) {
	return acp.WriteTextFileResponse{}, acp.NewMethodNotFound("fs/write_text_file")
}

func (c *testClient) CreateTerminal(context.Context, acp.CreateTerminalRequest) (acp.CreateTerminalResponse, error) {
	return acp.CreateTerminalResponse{}, acp.NewMethodNotFound("terminal/create")
}

func (c *testClient) KillTerminal(context.Context, acp.KillTerminalRequest) (acp.KillTerminalResponse, error) {
	return acp.KillTerminalResponse{}, acp.NewMethodNotFound("terminal/kill")
}

func (c *testClient) TerminalOutput(context.Context, acp.TerminalOutputRequest) (acp.TerminalOutputResponse, error) {
	return acp.TerminalOutputResponse{}, acp.NewMethodNotFound("terminal/output")
}

func (c *testClient) ReleaseTerminal(context.Context, acp.ReleaseTerminalRequest) (acp.ReleaseTerminalResponse, error) {
	return acp.ReleaseTerminalResponse{}, acp.NewMethodNotFound("terminal/release")
}

func (c *testClient) WaitForTerminalExit(context.Context, acp.WaitForTerminalExitRequest) (acp.WaitForTerminalExitResponse, error) {
	return acp.WaitForTerminalExitResponse{}, acp.NewMethodNotFound("terminal/wait_for_exit")
}

type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func assertRequestError(t *testing.T, err error, code int, message string) {
	t.Helper()
	var re *acp.RequestError
	if !errors.As(err, &re) {
		t.Fatalf("error is %v, want an ACP request error with code %d and message %q", err, code, message)
	}
	if re.Code != code || re.Message != message {
		t.Errorf("error has code %d and message %q, want %d and %q", re.Code, re.Message, code, message)
	}
}

func equalStrings(got, want []string) bool {
	if len(got) != len(want) {
		return false
	}
	for i := range got {
		if got[i] != want[i] {
			return false
		}
	}
	return true
}

func TestAPermissionThatDoesNotWaitLetsTheScriptGoOn(t *testing.T) {
	h := startAgent(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "call_1", "title": "go test ./...", "no_wait": true, "options": [{"id": "allow", "name": "Allow once", "kind": "allow_once"}]}},
		{"pause": "500ms"},
		{"stderr": "adapter going down"},
		{"exit": 3}
	]}]}`)
	session := h.ready(t)

	h.promptAsync(session, "go")
	req := h.peer.nextPermission(t)
	if req.params.ToolCall.ToolCallId != "call_1" {
		t.Errorf("permission is for %q, want %q", req.params.ToolCall.ToolCallId, "call_1")
	}
	if code := h.waitExit(t); code != 3 {
		t.Errorf("exit code is %d, want 3 with the permission still unanswered", code)
	}
	if got := h.stderr.String(); got != "adapter going down\n" {
		t.Errorf("standard error is %q, want %q", got, "adapter going down\n")
	}
}

func TestClosingTheOutputEndsTheConnectionButNotTheAgent(t *testing.T) {
	h := startAgent(t, `{"prompts": [{"steps": [{"reply": "before"}, {"close_output": {}}]}]}`)
	session := h.ready(t)

	h.promptAsync(session, "close your output")

	select {
	case <-h.client.Done():
	case <-time.After(waitLimit):
		t.Fatal("the connection never closed")
	}
	select {
	case err := <-h.served:
		t.Errorf("Serve returned %v after the output closed, want the agent still running", err)
	case code := <-h.exits:
		t.Errorf("the agent exited with code %d after the output closed, want it still running", code)
	case <-time.After(200 * time.Millisecond):
	}
}

func TestToolCallContentIsSentAsWrittenAndAnEmptyListIsSentEmpty(t *testing.T) {
	h := startAgent(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Edit notes.txt", "kind": "edit", "content": [
			{"type": "diff", "path": "/p/notes.txt", "oldText": "a\n", "newText": "b\n"},
			{"type": "content", "content": {"type": "text", "text": "Done"}},
			{"type": "content", "content": {"type": "image", "data": "aGk=", "mimeType": "image/png"}}
		]}},
		{"tool_update": {"id": "call_1", "status": "in_progress"}},
		{"tool_update": {"id": "call_1", "content": []}},
		{"tool_update": {"id": "call_1", "content": [{"type": "diff", "path": "/p/notes.txt", "newText": "c\n"}]}},
		{"tool_call": {"id": "call_2", "title": "Read go.mod"}}
	]}]}`)
	h.prompt(t, h.ready(t))

	updates := h.peer.updates()
	if len(updates) != 5 {
		t.Fatalf("received %d updates, want 5: %+v", len(updates), updates)
	}
	start := updates[0].ToolCall
	if start == nil || len(start.Content) != 3 {
		t.Fatalf("first update is %+v, want a tool call with 3 content items", updates[0])
	}
	if d := start.Content[0].Diff; d == nil || d.Path != "/p/notes.txt" || d.OldText == nil || *d.OldText != "a\n" || d.NewText != "b\n" {
		t.Errorf("first content item is %+v, want the diff of /p/notes.txt from a to b", start.Content[0])
	}
	if c := start.Content[1].Content; c == nil || c.Content.Text == nil || c.Content.Text.Text != "Done" {
		t.Errorf("second content item is %+v, want the text Done", start.Content[1])
	}
	if c := start.Content[2].Content; c == nil || c.Content.Image == nil || c.Content.Image.MimeType != "image/png" {
		t.Errorf("third content item is %+v, want a PNG image", start.Content[2])
	}
	if got := updates[1].ToolCallUpdate.Content; !got.IsUnset() {
		t.Errorf("an update with no content member carries %+v, want content left out", got)
	}
	if got, ok := updates[2].ToolCallUpdate.Content.Value(); !ok || got == nil || len(got) != 0 {
		t.Errorf("an update with an empty content list carries %+v, want an empty list", got)
	}
	if got, _ := updates[3].ToolCallUpdate.Content.Value(); len(got) != 1 || got[0].Diff == nil || got[0].Diff.OldText != nil {
		t.Errorf("an update with a diff and no old text carries %+v, want one diff with no old text", got)
	}
	if got := updates[4].ToolCall.Content; len(got) != 0 {
		t.Errorf("a tool call with no content member carries %+v, want none", got)
	}
}

func TestPermissionContentIsSentWithTheRequestsToolCall(t *testing.T) {
	h := startAgent(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "call_1", "title": "Approve Plan", "kind": "switch_mode",
			"content": [{"type": "content", "content": {"type": "text", "text": "1. Write the test"}}],
			"options": [{"id": "yes", "name": "Yes", "kind": "allow_once"}]}},
		{"permission": {"tool_call": "call_2", "title": "ls", "options": [{"id": "yes", "name": "Yes", "kind": "allow_once"}]}}
	]}]}`)
	session := h.ready(t)
	done := h.promptAsync(session, "go")

	first := h.peer.nextPermission(t)
	got, ok := first.params.ToolCall.Content.Value()
	if !ok || len(got) != 1 || got[0].Content == nil || got[0].Content.Content.Text == nil || got[0].Content.Content.Text.Text != "1. Write the test" {
		t.Errorf("the first request's content is %+v, want the text 1. Write the test", first.params.ToolCall.Content)
	}
	first.answer <- acp.NewRequestPermissionOutcomeSelected("yes")
	second := h.peer.nextPermission(t)
	if !second.params.ToolCall.Content.IsUnset() {
		t.Errorf("the second request's content is %+v, want it left out", second.params.ToolCall.Content)
	}
	second.answer <- acp.NewRequestPermissionOutcomeSelected("yes")
	done.wait(t)
}

func TestAWaitForFileHoldsTheScriptUntilTheFileExists(t *testing.T) {
	gate := filepath.Join(t.TempDir(), "gate")
	h := startAgent(t, `{"prompts": [{"steps": [{"wait_for_file": "`+gate+`"}, {"stderr": "past the gate"}]}]}`)
	session := h.ready(t)

	done := h.promptAsync(session, "go")
	time.Sleep(300 * time.Millisecond)
	if got := h.stderr.String(); got != "" {
		t.Fatalf("standard error is %q before the file exists, want nothing", got)
	}
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	done.wait(t)
	if got := h.stderr.String(); got != "past the gate\n" {
		t.Errorf("standard error is %q once the file exists, want %q", got, "past the gate\n")
	}
}

func TestAWaitForFileGivesUpWithAnError(t *testing.T) {
	old := fakeagent.WaitForFileLimit
	fakeagent.WaitForFileLimit = 200 * time.Millisecond
	t.Cleanup(func() { fakeagent.WaitForFileLimit = old })
	gate := filepath.Join(t.TempDir(), "never")
	h := startAgent(t, `{"prompts": [{"steps": [{"wait_for_file": "`+gate+`"}]}]}`)
	session := h.ready(t)

	_, err := h.client.Prompt(h.ctx(t), acp.PromptRequest{
		SessionId: acp.SessionId(session),
		Prompt:    []acp.ContentBlock{acp.TextBlock("go")},
	})
	assertRequestError(t, err, -32603, "the file "+gate+" did not appear within 200ms")
}
