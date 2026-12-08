package e2e

import (
	"syscall"
	"testing"

	"github.com/ithinkicam/chorale/internal/service"
)

func TestContentIsReplayedTheSameAfterARestart(t *testing.T) {
	env := newServiceEnv(t)
	env.Script = `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "go test ./...", "kind": "execute", "content": [
			{"type": "content", "content": {"type": "text", "text": "starting"}}
		]}},
		{"tool_update": {"id": "call_1", "status": "completed"}},
		{"tool_update": {"id": "call_1", "content": [
			{"type": "content", "content": {"type": "text", "text": "all passed"}}
		]}}
	]}]}`
	folder := projectFolder(t)
	env.TrustFolders(t, folder)
	r := env.StartService(t)
	c := env.Connect(t)
	id, _ := startAndWait(t, c, folder, service.StateReady)
	mustPrompt(t, c, id, "go")
	eventsUntilReady(t, c)
	if err := r.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatalf("sending SIGTERM: %v", err)
	}
	r.Wait(t)

	env.StartService(t)
	var calls []service.Event
	for _, e := range replay(t, env.Connect(t), id) {
		if e.Kind == service.KindToolCall {
			calls = append(calls, e)
		}
	}

	if len(calls) != 3 {
		t.Fatalf("the replay has %d tool call events, want 3: %+v", len(calls), calls)
	}
	assertOneText(t, calls[0], "starting")
	if calls[1].Content != nil {
		t.Errorf("the status update's content is %+v, want none", calls[1].Content)
	}
	assertOneText(t, calls[2], "all passed")
}
