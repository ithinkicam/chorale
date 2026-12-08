package e2e

import (
	"testing"

	"github.com/ithinkicam/chorale/internal/api"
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
