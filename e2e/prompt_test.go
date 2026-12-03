package e2e

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/service"
)

func readySession(t *testing.T, script string) (*serviceEnv, *api.Client, string) {
	t.Helper()
	env := newServiceEnv(t)
	env.Script = strings.ReplaceAll(script, "{{socket}}", env.SocketPath())
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	env.StartService(t)
	c := env.Connect(t)
	id, _ := startAndWait(t, c, folder, service.StateReady)
	return env, c, id
}

func prompt(t *testing.T, c *api.Client, session, text string) error {
	t.Helper()
	return c.Call(ctxFor(t), "session.prompt", map[string]string{"session": session, "text": text}, nil)
}

func mustPrompt(t *testing.T, c *api.Client, session, text string) {
	t.Helper()
	if err := prompt(t, c, session, text); err != nil {
		t.Fatalf("session.prompt returned %v, want {}", err)
	}
}

func eventsUntilReady(t *testing.T, c *api.Client) []service.Event {
	t.Helper()
	var events []service.Event
	for {
		e := nextEvent(t, c)
		events = append(events, e)
		if e.Kind == service.KindState && e.State == service.StateReady {
			return events
		}
		if e.Kind == service.KindState && (e.State == service.StateFailed || e.State == service.StateStopped) {
			t.Fatalf("the session became %q (%s) during the turn", e.State, e.Message)
		}
	}
}

func waitForKind(t *testing.T, c *api.Client, kind string) service.Event {
	t.Helper()
	for {
		if e := nextEvent(t, c); e.Kind == kind {
			return e
		}
	}
}

func describe(events []service.Event) []string {
	var out []string
	for _, e := range events {
		switch e.Kind {
		case service.KindState:
			out = append(out, "state "+string(e.State))
		case service.KindTurnEnd:
			out = append(out, "turn_end "+e.Reason+" "+e.Message)
		case service.KindToolCall:
			out = append(out, strings.Join([]string{"tool_call", e.ToolCall, e.Title, e.ToolKind, e.Status}, " "))
		default:
			out = append(out, e.Kind+" "+e.Text)
		}
	}
	return out
}

func assertEvents(t *testing.T, got []service.Event, want ...string) {
	t.Helper()
	g := describe(got)
	if strings.Join(g, "\n") != strings.Join(want, "\n") {
		t.Errorf("the events are\n%s\nwant\n%s", strings.Join(g, "\n"), strings.Join(want, "\n"))
	}
}

func lastSeq(t *testing.T, c *api.Client, session string) int64 {
	t.Helper()
	for _, s := range listSessions(t, c) {
		if s.Session == session {
			return s.LastSeq
		}
	}
	t.Fatalf("session.list doesn't hold %s", session)
	return 0
}

func waitForLastSeq(t *testing.T, c *api.Client, session string, atLeast int64) {
	t.Helper()
	deadline := time.Now().Add(serviceWait)
	for lastSeq(t, c, session) < atLeast {
		if time.Now().After(deadline) {
			t.Fatalf("the session never reached event %d", atLeast)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func promptsReceived(t *testing.T, env *serviceEnv) []string {
	t.Helper()
	var texts []string
	for _, m := range readRecord(t, env).Received("session/prompt") {
		var params struct {
			Prompt []struct {
				Text string `json:"text"`
			} `json:"prompt"`
		}
		if err := json.Unmarshal(m.Params, &params); err != nil {
			t.Fatalf("decoding session/prompt: %v", err)
		}
		var text strings.Builder
		for _, block := range params.Prompt {
			text.WriteString(block.Text)
		}
		texts = append(texts, text.String())
	}
	return texts
}

const slowChunks = `{"prompts": [{"steps": [
	{"reply": "one"}, {"pause": "200ms"},
	{"reply": "two"}, {"pause": "200ms"},
	{"reply": "three"}, {"pause": "200ms"},
	{"reply": "four"}, {"pause": "200ms"},
	{"reply": "five"}
]}]}`

const workingScript = `{"prompts": [{"steps": [{"reply": "a"}, {"pause": "2s"}]}]}`

func TestAPromptAndItsStreamedReply(t *testing.T) {
	env, c, id := readySession(t, `{"prompts": [{"steps": [{"reply": "Hello"}, {"reply": ", "}, {"reply": "Cami."}]}]}`)

	mustPrompt(t, c, id, "Say hello")

	assertEvents(t, eventsUntilReady(t, c),
		"prompt Say hello",
		"state working",
		"reply Hello",
		"reply , ",
		"reply Cami.",
		"turn_end finished ",
		"state ready",
	)
	if got := promptsReceived(t, env); len(got) != 1 || got[0] != "Say hello" {
		t.Errorf("the fake agent received the prompts %q, want just Say hello", got)
	}
}

func TestThoughtsAreReported(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [{"thought": "Checking the tests"}, {"reply": "Done"}]}]}`)

	mustPrompt(t, c, id, "Check")

	thought, reply := -1, -1
	for i, e := range eventsUntilReady(t, c) {
		if e.Kind == service.KindThought && e.Text == "Checking the tests" {
			thought = i
		}
		if e.Kind == service.KindReply && e.Text == "Done" {
			reply = i
		}
	}
	if thought < 0 || reply < 0 || thought > reply {
		t.Errorf("the thought is event %d and the reply %d, want the thought first", thought, reply)
	}
}

func TestAPromptWhileWorkingIsRefused(t *testing.T) {
	env, c, id := readySession(t, workingScript)
	mustPrompt(t, c, id, "first")
	waitForKind(t, c, service.KindReply)

	err := prompt(t, c, id, "second")
	assertRemoteError(t, err, service.CodeWrongState, "working")
	if got := promptsReceived(t, env); len(got) != 1 || got[0] != "first" {
		t.Errorf("the fake agent received the prompts %q, want only the first", got)
	}
}

func TestWrongStateErrorCode(t *testing.T) {
	_, c, id := readySession(t, workingScript)
	mustPrompt(t, c, id, "first")
	waitForKind(t, c, service.KindReply)

	assertRemoteError(t, prompt(t, c, id, "second"), -32002, "working")
}

func TestAPromptThatIsTooLong(t *testing.T) {
	env, c, id := readySession(t, `{}`)

	err := prompt(t, c, id, strings.Repeat("a", 1<<20+1))
	assertRemoteError(t, err, service.CodePromptTooLong, "too long")
	if got := promptsReceived(t, env); len(got) != 0 {
		t.Errorf("the fake agent received %d prompts, want none", len(got))
	}
}

func TestPromptTooLongErrorCode(t *testing.T) {
	_, c, id := readySession(t, `{}`)

	assertRemoteError(t, prompt(t, c, id, strings.Repeat("a", 1<<20+1)), -32009, "")
}

func TestAUsageLimitEndsTheTurn(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [{"error": {"message": "Usage limit reached"}}]}]}`)

	mustPrompt(t, c, id, "go")

	events := eventsUntilReady(t, c)
	assertEvents(t, events[len(events)-2:], "turn_end error Usage limit reached", "state ready")
}

func TestAToolCallAndItsCompletion(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Read go.mod", "kind": "read", "status": "pending"}},
		{"tool_update": {"id": "call_1", "status": "completed"}}
	]}]}`)

	mustPrompt(t, c, id, "go")

	var calls []service.Event
	for _, e := range eventsUntilReady(t, c) {
		if e.Kind == service.KindToolCall {
			calls = append(calls, e)
		}
	}
	assertEvents(t, calls,
		"tool_call call_1 Read go.mod read pending",
		"tool_call call_1 Read go.mod read completed",
	)
}

func TestAPlanWithTwoEntries(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [{"plan": [
		{"content": "Write the test", "priority": "high", "status": "in_progress"},
		{"content": "Make it pass", "priority": "medium", "status": "pending"}
	]}]}]}`)

	mustPrompt(t, c, id, "go")

	var plans []service.Event
	for _, e := range eventsUntilReady(t, c) {
		if e.Kind == service.KindPlan {
			plans = append(plans, e)
		}
	}
	want := []service.PlanEntry{{Text: "Write the test", Status: "in progress"}, {Text: "Make it pass", Status: "pending"}}
	if len(plans) != 1 || len(plans[0].Entries) != 2 || plans[0].Entries[0] != want[0] || plans[0].Entries[1] != want[1] {
		t.Errorf("the plan events are %+v, want one with %+v", plans, want)
	}
}

func TestAnUnknownSession(t *testing.T) {
	_, c, _ := runningService1(t)

	err := prompt(t, c, "s-unknown", "hello")
	assertRemoteError(t, err, -32001, "s-unknown")
	assertRemoteError(t, err, -32001, "No session")
}

func assertSeqs(t *testing.T, c *api.Client, from, to int64) {
	t.Helper()
	for want := from; want <= to; want++ {
		if e := nextEvent(t, c); e.Seq != want {
			t.Fatalf("received event %d (%s), want %d", e.Seq, e.Kind, want)
		}
	}
}

func assertNoEventWithin(t *testing.T, c *api.Client, d time.Duration) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), d)
	defer cancel()
	if e, err := c.Next(ctx); err == nil {
		t.Errorf("received event %d (%s), want no more", e.Seq, e.Kind)
	}
}

func TestReconnectingMissesNothing(t *testing.T) {
	env, c, id := readySession(t, `{"prompts": [{"steps": [
		{"pause": "300ms"},
		{"reply": "a"}, {"reply": "b"}, {"reply": "c"}, {"reply": "d"}, {"reply": "e"},
		{"pause": "1s"}
	]}]}`)
	mustPrompt(t, c, id, "go")
	assertSeqs(t, c, 3, 4)
	if err := c.Close(); err != nil {
		t.Fatalf("disconnecting: %v", err)
	}

	again := env.Connect(t)
	waitForLastSeq(t, again, id, 9)
	if got := lastSeq(t, again, id); got != 9 {
		t.Fatalf("the session has %d events, want 9 before reconnecting", got)
	}
	subscribe(t, again, id, 4)
	assertSeqs(t, again, 5, 11)
	assertNoEventWithin(t, again, 200*time.Millisecond)
}

func TestEventsThatHappenDuringReplay(t *testing.T) {
	steps := make([]string, 0, 600)
	for range 300 {
		steps = append(steps, `{"reply": "x"}`, `{"pause": "2ms"}`)
	}
	env, c, id := readySession(t, `{"prompts": [{"steps": [`+strings.Join(steps, ",")+`]}]}`)
	mustPrompt(t, c, id, "go")
	waitForLastSeq(t, c, id, 200)

	late := env.Connect(t)
	subscribe(t, late, id, 0)
	want := int64(1)
	for {
		e := nextEvent(t, late)
		if e.Seq != want {
			t.Fatalf("received event %d, want %d", e.Seq, want)
		}
		want++
		if e.Kind == service.KindState && e.State == service.StateReady && e.Seq > 200 {
			break
		}
	}
	if want <= 201 {
		t.Errorf("received events up to %d, want past 200", want-1)
	}
}

type rawFrame struct {
	ID     *int   `json:"id"`
	Method string `json:"method"`
	Params struct {
		Seq  int64  `json:"seq"`
		Kind string `json:"kind"`
	} `json:"params"`
}

func rawConnect(t *testing.T, env *serviceEnv) *websocket.Conn {
	t.Helper()
	conn, resp, err := websocket.Dial(ctxFor(t), "ws://chorale/v1", &websocket.DialOptions{HTTPClient: env.UnixHTTPClient()})
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close() // the handshake's body is never read
	}
	if err != nil {
		t.Fatalf("opening a raw WebSocket: %v", err)
	}
	t.Cleanup(func() { _ = conn.CloseNow() }) // closing a test connection
	return conn
}

func rawSend(t *testing.T, conn *websocket.Conn, request string) {
	t.Helper()
	if err := conn.Write(ctxFor(t), websocket.MessageText, []byte(request)); err != nil {
		t.Fatalf("sending %s: %v", request, err)
	}
}

func rawRead(ctx context.Context, conn *websocket.Conn) (rawFrame, error) {
	_, data, err := conn.Read(ctx)
	if err != nil {
		return rawFrame{}, err
	}
	var f rawFrame
	return f, json.Unmarshal(data, &f)
}

func TestUnsubscribingStopsTheEvents(t *testing.T) {
	env, c, id := readySession(t, slowChunks)
	conn := rawConnect(t, env)
	rawSend(t, conn, `{"jsonrpc":"2.0","id":1,"method":"session.subscribe","params":{"session":"`+id+`","after":2}}`)
	mustPrompt(t, c, id, "go")

	for {
		f, err := rawRead(ctxFor(t), conn)
		if err != nil {
			t.Fatalf("reading: %v", err)
		}
		if f.Method == "session.event" && f.Params.Kind == service.KindReply {
			break
		}
	}
	rawSend(t, conn, `{"jsonrpc":"2.0","id":2,"method":"session.unsubscribe","params":{"session":"`+id+`"}}`)
	for {
		f, err := rawRead(ctxFor(t), conn)
		if err != nil {
			t.Fatalf("reading: %v", err)
		}
		if f.ID != nil && *f.ID == 2 {
			break
		}
	}

	waitForState(t, c, service.StateReady)
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	if f, err := rawRead(ctx, conn); err == nil {
		t.Errorf("received %+v after the unsubscribe response, want nothing", f)
	}
}

func TestSubscribingAgainStartsAgain(t *testing.T) {
	_, c, id := readySession(t, `{}`)
	mustPrompt(t, c, id, "go")
	eventsUntilReady(t, c)
	if got := lastSeq(t, c, id); got != 6 {
		t.Fatalf("the session has %d events, want 6", got)
	}

	subscribe(t, c, id, 3)
	assertSeqs(t, c, 4, 6)
	mustPrompt(t, c, id, "again")
	assertSeqs(t, c, 7, 10)
	assertNoEventWithin(t, c, 200*time.Millisecond)
}

func TestTheTurnCarriesOnAfterTheClientLeaves(t *testing.T) {
	env, c, id := readySession(t, slowChunks)
	leaving := env.Connect(t)
	subscribe(t, leaving, id, 2)
	mustPrompt(t, leaving, id, "go")
	waitForKind(t, leaving, service.KindReply)
	if err := leaving.Close(); err != nil {
		t.Fatalf("disconnecting: %v", err)
	}

	end := waitForKind(t, c, service.KindTurnEnd)
	if end.Reason != "finished" {
		t.Errorf("the turn ended %q, want finished", end.Reason)
	}
	events, err := service.ReadTranscriptEvents(service.TranscriptPath(env.ServiceFolder(), id))
	if err != nil {
		t.Fatalf("reading the transcript: %v", err)
	}
	var replies []string
	for _, e := range events {
		if e.Kind == service.KindReply {
			replies = append(replies, e.Text)
		}
	}
	if strings.Join(replies, " ") != "one two three four five" {
		t.Errorf("the transcript holds the replies %q, want all five", replies)
	}
}

func TestAPromptOf10000Lines(t *testing.T) {
	env, c, id := readySession(t, `{}`)
	lines := make([]string, 10000)
	for i := range lines {
		lines[i] = strings.Repeat(string(rune('a'+i%26)), 50)
	}
	text := strings.Join(lines, "\n")

	mustPrompt(t, c, id, text)

	e := waitForKind(t, c, service.KindPrompt)
	if e.Text != text {
		t.Errorf("the prompt event holds %d bytes, want the %d-byte prompt unchanged", len(e.Text), len(text))
	}
	waitForState(t, c, service.StateReady)
	if got := promptsReceived(t, env); len(got) != 1 || got[0] != text {
		t.Errorf("the fake agent received %d prompts, want the whole prompt unchanged", len(got))
	}
	callStatus(t, c)
}

func TestAMessageThatIsTooBig(t *testing.T) {
	env, c, id := readySession(t, `{}`)
	conn := rawConnect(t, env)

	big := `{"jsonrpc":"2.0","id":1,"method":"session.prompt","params":{"session":"` + id + `","text":"` + strings.Repeat("a", 5<<20) + `"}}`
	writeErr := conn.Write(ctxFor(t), websocket.MessageText, []byte(big))
	_, err := rawRead(ctxFor(t), conn)
	if status := websocket.CloseStatus(err); status != websocket.StatusMessageTooBig {
		t.Errorf("the connection ended with %v after the write returned %v (status %d), want status 1009", err, writeErr, status)
	}

	if got := listSessions(t, c); len(got) != 1 || got[0].State != service.StateReady || got[0].LastSeq != 2 {
		t.Errorf("session.list holds %+v, want the session still ready with 2 events", got)
	}
	callStatus(t, env.Connect(t))
}

func TestSubscribingFromZeroSendsASessionOfMoreThanTenThousandEvents(t *testing.T) {
	const session = "s-20261202-130000-abcdef"
	env := newServiceEnv(t)
	folder := projectFolder(t)
	dir := filepath.Dir(transcriptPath(env, session))
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatalf("creating %s: %v", dir, err)
	}
	for _, d := range []string{env.ServiceFolder(), filepath.Dir(dir), dir} {
		if err := os.Chmod(d, 0o700); err != nil {
			t.Fatalf("making %s private: %v", d, err)
		}
	}
	at := time.Date(2026, 12, 2, 13, 0, 0, 0, time.UTC)
	header, err := json.Marshal(map[string]any{"session": session, "folder": folder, "created": at})
	if err != nil {
		t.Fatalf("encoding the header: %v", err)
	}
	version := "0.114.0"
	events := []service.Event{
		{Kind: service.KindState, State: service.StateStarting},
		{Kind: service.KindState, State: service.StateReady, ACPSession: "acp-1", AdapterVersion: &version},
		{Kind: service.KindPrompt, Text: "go"},
		{Kind: service.KindState, State: service.StateWorking},
	}
	for range service.MaxQueuedEvents + 100 {
		events = append(events, service.Event{Kind: service.KindReply, Text: "x"})
	}
	events = append(events, service.Event{Kind: service.KindState, State: service.StateStopped})
	var data bytes.Buffer
	data.Write(append(header, '\n'))
	for i := range events {
		events[i].Seq = int64(i + 1)
		events[i].Session = session
		events[i].Time = at
		line, err := json.Marshal(events[i])
		if err != nil {
			t.Fatalf("encoding event %d: %v", i+1, err)
		}
		data.Write(append(line, '\n'))
	}
	if err := os.WriteFile(transcriptPath(env, session), data.Bytes(), 0o600); err != nil {
		t.Fatalf("writing the transcript: %v", err)
	}
	env.StartService(t)

	c := env.Connect(t)
	subscribe(t, c, session, 0)

	for want := int64(1); want <= int64(len(events)); want++ {
		if e := nextEvent(t, c); e.Seq != want {
			t.Fatalf("received event %d, want %d", e.Seq, want)
		}
	}
}

func TestAClientThatStopsReadingIsDisconnected(t *testing.T) {
	reply := `{"reply": "` + strings.Repeat("x", 1000) + `"}`
	var steps []string
	for i := range service.MaxQueuedEvents + 100 {
		if i%200 == 0 {
			steps = append(steps, `{"pause": "50ms"}`)
		}
		steps = append(steps, reply)
	}
	env, c, id := readySession(t, `{"prompts": [{"steps": [`+strings.Join(steps, ",")+`]}]}`)
	stalled := rawConnect(t, env)
	rawSend(t, stalled, fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"session.subscribe","params":{"session":%q,"after":%d}}`, id, lastSeq(t, c, id)))

	mustPrompt(t, c, id, "go")
	eventsUntilReady(t, c)

	status := []byte(`{"jsonrpc":"2.0","id":2,"method":"service.status"}`)
	deadline := time.Now().Add(5 * time.Second)
	for {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		err := stalled.Write(ctx, websocket.MessageText, status)
		cancel()
		if err != nil {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("the client that stopped reading is still connected after %d live events were queued for it", service.MaxQueuedEvents+100)
		}
		time.Sleep(50 * time.Millisecond)
	}
}
