package e2e

import (
	"encoding/json"
	"strings"
	"syscall"
	"testing"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/service"
)

type subscription struct {
	LastSeq int64 `json:"lastSeq"`
}

func subscribeFrom(t *testing.T, c *api.Client, session string, after int64) subscription {
	t.Helper()
	var result subscription
	params := map[string]any{"session": session, "after": after}
	if err := c.Call(ctxFor(t), "session.subscribe", params, &result); err != nil {
		t.Fatalf("session.subscribe returned %v, want a result", err)
	}
	return result
}

func TestTheSubscriptionSaysWhereTheReplayEnds(t *testing.T) {
	env, c, id := readySession(t, `{"prompts": [{"steps": []}]}`)
	mustPrompt(t, c, id, "go")
	eventsUntilReady(t, c)
	waitForLastSeq(t, c, id, 6)

	late := env.Connect(t)
	result := subscribeFrom(t, late, id, 0)

	if result.LastSeq != 6 {
		t.Errorf("the result's lastSeq is %d, want 6", result.LastSeq)
	}
	assertSeqs(t, late, 1, 6)
}

func TestTheReplaysEndWhileEventsStream(t *testing.T) {
	steps := make([]string, 0, 600)
	for range 300 {
		steps = append(steps, `{"reply": "x"}`, `{"pause": "2ms"}`)
	}
	env, c, id := readySession(t, `{"prompts": [{"steps": [`+strings.Join(steps, ",")+`]}]}`)
	mustPrompt(t, c, id, "go")
	waitForLastSeq(t, c, id, 200)

	conn := rawConnect(t, env)
	rawSend(t, conn, `{"jsonrpc":"2.0","id":7,"method":"session.subscribe","params":{"session":"`+id+`","after":0}}`)
	_, first, err := conn.Read(ctxFor(t))
	if err != nil {
		t.Fatalf("reading the first frame: %v", err)
	}
	var response struct {
		ID     *int          `json:"id"`
		Result *subscription `json:"result"`
	}
	if err := json.Unmarshal(first, &response); err != nil || response.ID == nil || response.Result == nil {
		t.Fatalf("the first frame is %s, want the response to the subscription", first)
	}
	last := response.Result.LastSeq
	if last < 200 {
		t.Errorf("the result's lastSeq is %d, want at least 200", last)
	}
	for want := int64(1); want <= last+5; want++ {
		frame, err := rawRead(ctxFor(t), conn)
		if err != nil {
			t.Fatalf("reading event %d: %v", want, err)
		}
		if frame.Params.Seq != want {
			t.Fatalf("received event %d, want %d", frame.Params.Seq, want)
		}
	}
}

func TestAPastSessionsReplayEndsAtItsLastEvent(t *testing.T) {
	env := newServiceEnv(t)
	env.Script = `{"prompts": [{"steps": [{"reply": "a"}, {"reply": "b"}, {"reply": "c"}]}]}`
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	r := env.StartService(t)
	c := env.Connect(t)
	id, _ := startAndWait(t, c, folder, service.StateReady)
	mustPrompt(t, c, id, "go")
	eventsUntilReady(t, c)
	waitForLastSeq(t, c, id, 9)
	if err := r.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatalf("sending SIGTERM: %v", err)
	}
	r.Wait(t)

	env.StartService(t)
	again := env.Connect(t)
	if got := sessionState(t, again, id); got != service.StateStopped || lastSeq(t, again, id) != 10 {
		t.Fatalf("the session is %q with %d events, want stopped with 10", got, lastSeq(t, again, id))
	}
	result := subscribeFrom(t, again, id, 0)

	if result.LastSeq != 10 {
		t.Errorf("the result's lastSeq is %d, want 10", result.LastSeq)
	}
	assertSeqs(t, again, 1, 10)
}
