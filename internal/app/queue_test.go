package app_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"

	"github.com/ithinkicam/chorale/internal/termtest"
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

func TestARequestThatArrivesWhileTypingDoesntTakeEnter(t *testing.T) {
	gate := filepath.Join(t.TempDir(), "typed")
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [
		{"wait_for_file": "`+gate+`"},
		{"permission": {"tool_call": "c1", "title": "rm notes.txt", "options": [
			{"id": "yes", "name": "Yes", "kind": "allow_once"},
			{"id": "no", "name": "No", "kind": "reject_once"}]}}]}]}`)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("♪ working")
	a.Type("and then")
	a.WaitForText("and then")
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	a.WaitForText("Tab to answer")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	a.WaitForText("you · queued")
	wantLines(t, a, "⚑ Claude asks permission", "and then")
	wantNoAnswer(t, svc)
}

func TestTabMovesFocusBackToTheBox(t *testing.T) {
	a, svc, _ := askingSession(t, askScript)
	a.WaitForText("▶ 1  Yes (allow once)")
	a.Send(tea.KeyPressMsg{Code: tea.KeyTab})
	a.WaitForText("▸ Prompt")
	wantNoLine(t, a, "▶")

	a.Send(tea.KeyPressMsg{Code: tea.KeyTab})

	a.WaitForText("▶ 1  Yes (allow once)")
	wantNoLine(t, a, "▸ Prompt")
	wantNoAnswer(t, svc)
}

// workingSession opens a session whose fake agent works on a first prompt until the file gate
// exists, then says "Gate open." and works on nothing else.
func workingSession(t *testing.T) (*termtest.App, *termtest.Service, string) {
	t.Helper()
	gate := filepath.Join(t.TempDir(), "turn")
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [{"wait_for_file": "`+gate+`"}, {"reply": "Gate open."}]}, {"steps": [{"reply": "Second turn."}]}]}`)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("♪ working")
	return a, svc, gate
}

func queueAPrompt(a *termtest.App, text string) {
	a.Type(text)
	a.WaitForText(text)
	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})
	a.WaitForText("you · queued")
}

func TestASecondPromptWhileOneIsQueued(t *testing.T) {
	a, _, _ := workingSession(t)
	queueAPrompt(a, "first")
	a.Type("second")
	a.WaitForText("second")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	waitForStatus(a, "A prompt is already queued. Esc takes it back.")
	if text := promptText(t, a.ModelTerm); text != "second" {
		t.Errorf("the prompt is %q, want \"second\"", text)
	}
}
