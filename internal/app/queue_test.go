package app_test

import (
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
)

func TestAPromptQueuedDuringATurn(t *testing.T) {
	a, svc, id := openSession(t, "", `{"prompts": [
		{"steps": [{"reply": "Looking."}, {"pause": "2s"}]},
		{"steps": [{"reply": "Docs checked."}]}]}`)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("♪ working")
	a.Type("also check the docs")
	a.WaitForText("also check the docs")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	a.WaitForText("you · queued")
	wantLines(t, a, "also check the docs")
	if text := promptText(t, a.ModelTerm); text != "" {
		t.Errorf("the prompt is %q, want it empty", text)
	}
	a.WaitForText("Docs checked.")
	var sent []string
	for _, p := range svc.FakeAgentRecord(t).Received("session/prompt") {
		sent = append(sent, string(p.Params))
	}
	if len(sent) != 2 || !strings.Contains(sent[1], "also check the docs") {
		t.Errorf("the fake agent received %d prompts %v, want a second holding \"also check the docs\"", len(sent), sent)
	}
}
