package app_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"

	"github.com/ithinkicam/chorale/internal/service"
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

func openGate(t *testing.T, gate string) {
	t.Helper()
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestEscTakesBackAQueuedPrompt(t *testing.T) {
	a, svc, gate := workingSession(t)
	queueAPrompt(a, "also check the docs")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEscape})

	waitForStatus(a, "Your queued prompt is back in the box.")
	if text := promptText(t, a.ModelTerm); !strings.HasPrefix(text, "also check the docs") {
		t.Errorf("the prompt starts %q, want \"also check the docs\"", text)
	}
	wantNoLine(t, a, "you · queued")
	openGate(t, gate)
	a.WaitForText("Gate open.")
	a.WaitForText("✓ ready")
	for _, p := range svc.FakeAgentRecord(t).Received("session/prompt") {
		if strings.Contains(string(p.Params), "also check the docs") {
			t.Errorf("the fake agent received the taken back prompt: %s", p.Params)
		}
	}
}

func TestATakenBackPromptGoesAfterTheTextInTheBox(t *testing.T) {
	a, _, _ := workingSession(t)
	queueAPrompt(a, "queued one")
	a.Type("typed")
	a.WaitForText("typed")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEscape})

	waitForStatus(a, "Your queued prompt is back in the box.")
	if text := promptText(t, a.ModelTerm); !strings.HasPrefix(text, "typed\nqueued one") {
		t.Errorf("the prompt starts %q, want \"typed\\nqueued one\"", text)
	}
	a.Send(tea.KeyPressMsg{Code: 'z', Mod: tea.ModCtrl})
	a.WaitFor("the undo", func(string) bool { return !strings.Contains(a.Text(), "queued one") })
}

func TestCtrlCTakesBackTheFirstPromptWhileStarting(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: `{"initialize": [{"pause": "3s"}]}`})
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20})
	a.WaitForText("No sessions yet.")
	a.Type("hello")
	a.WaitForText("hello")
	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})
	a.WaitForText("you · queued")

	a.Send(ctrlC())

	waitForStatus(a, "Your queued prompt is back in the box.")
	if text := promptText(t, a.ModelTerm); !strings.HasPrefix(text, "hello") {
		t.Errorf("the prompt starts %q, want \"hello\"", text)
	}
	requireRunning(t, a.ModelTerm)
	sessions := svc.Sessions(t)
	if len(sessions) != 1 {
		t.Fatalf("the service holds %d sessions, want 1", len(sessions))
	}
	svc.WaitForState(t, sessions[0].Session, service.StateReady)
	if prompts := svc.FakeAgentRecord(t).Received("session/prompt"); len(prompts) != 0 {
		t.Errorf("the fake agent received %d prompts, want none", len(prompts))
	}
}

func TestAQueuedPromptComesBackBeforeQuitting(t *testing.T) {
	a, _, _ := workingSession(t)
	queueAPrompt(a, "also check the docs")

	a.Send(ctrlC())

	waitForStatus(a, "Your queued prompt is back in the box.")
	if text := promptText(t, a.ModelTerm); !strings.HasPrefix(text, "also check the docs") {
		t.Errorf("the prompt starts %q, want \"also check the docs\"", text)
	}
	requireRunning(t, a.ModelTerm)
	wantNoLine(t, a, "Press Ctrl-C again to quit.")
}

func escape() tea.KeyPressMsg { return tea.KeyPressMsg{Code: tea.KeyEscape} }

func TestEscTwiceCancelsAWorkingTurn(t *testing.T) {
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [{"reply": "Working on it."}, {"pause": "30s"}]}]}`)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("Working on it.")

	a.Send(escape())
	a.WaitForText("Press Esc again to cancel the turn.")
	a.Send(escape())

	a.WaitForText("Turn ended: cancelled")
	a.WaitForText("✓ ready")
	if cancels := svc.FakeAgentRecord(t).Received("session/cancel"); len(cancels) == 0 {
		t.Errorf("the fake agent received no cancel")
	}
}

func TestAnotherKeyKeepsTheTurn(t *testing.T) {
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [{"reply": "Working on it."}, {"pause": "30s"}]}]}`)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("Working on it.")
	a.Send(escape())
	a.WaitForText("Press Esc again to cancel the turn.")

	a.Type("a")
	a.WaitFor("the message to go", func(screen string) bool { return !strings.Contains(screen, "Press Esc again") })
	a.Send(escape())

	a.WaitForText("Press Esc again to cancel the turn.")
	if cancels := svc.FakeAgentRecord(t).Received("session/cancel"); len(cancels) != 0 {
		t.Errorf("the fake agent received %d cancels, want none", len(cancels))
	}
}

func TestStoppingWithCtrlXTwice(t *testing.T) {
	a, svc, id := openSession(t, "", `{"prompts": []}`)

	a.Send(ctrlX)
	a.WaitForText("Press Ctrl-X again to stop the session.")
	a.Send(ctrlX)

	svc.WaitForState(t, id, service.StateStopped)
	a.WaitForText("■ stopped")
}

func TestAnotherKeyCancelsStopping(t *testing.T) {
	a, svc, id := openSession(t, "", `{"prompts": []}`)
	a.Send(ctrlX)
	a.WaitForText("Press Ctrl-X again to stop the session.")

	a.Type("a")
	a.WaitFor("the message to go", func(screen string) bool { return !strings.Contains(screen, "Press Ctrl-X again") })
	a.Send(ctrlX)

	a.WaitForText("Press Ctrl-X again to stop the session.")
	for _, session := range svc.Sessions(t) {
		if session.Session == id && session.State != service.StateReady {
			t.Errorf("the session is %q, want it still ready", session.State)
		}
	}
	wantLines(t, a, "✓ ready")
}
func TestCmdXWithNothingSelectedDoesntStop(t *testing.T) {
	a, svc, id := openSession(t, "", `{"prompts": []}`)

	a.Send(tea.KeyPressMsg{Code: 'x', Mod: tea.ModSuper})
	a.Send(tea.KeyPressMsg{Code: 'x', Mod: tea.ModSuper})
	a.Send(tea.KeyPressMsg{Code: 'x', Mod: tea.ModSuper})
	a.Send(ctrlX)
	a.WaitForText("Press Ctrl-X again to stop the session.")

	for _, session := range svc.Sessions(t) {
		if session.Session == id && session.State != service.StateReady {
			t.Errorf("the session is %q, want it still ready", session.State)
		}
	}
}

func TestANewSessionAfterStopping(t *testing.T) {
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [{"reply": "Started again."}]}]}`)
	svc.StopSession(t, id)
	a.WaitForText("■ stopped")
	a.Type("start again")
	a.WaitForText("start again")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	a.WaitForText("Started again.")
	var fresh []service.SessionInfo
	for _, session := range svc.Sessions(t) {
		if session.Session != id {
			fresh = append(fresh, session)
		}
	}
	if len(fresh) != 1 || fresh[0].Folder != svc.Folder {
		t.Fatalf("the service holds %v besides the stopped session, want one in %s", fresh, svc.Folder)
	}
	prompts := svc.FakeAgentRecord(t).Received("session/prompt")
	if len(prompts) == 0 || !strings.Contains(string(prompts[len(prompts)-1].Params), "start again") {
		t.Errorf("the fake agent received %v, want the prompt \"start again\"", prompts)
	}
}

func TestKeysWhileWorking(t *testing.T) {
	a, _, _ := workingSession(t)

	a.WaitForText("Esc cancel · PgUp scroll")
}

func TestCancellingStaysUntilTheTurnEnds(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: `{"prompts": [{"steps": [{"reply": "Working on it."}, {"pause": "30s"}]}]}`})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Folder: svc.Folder, Proxy: true})
	a.WaitForText("✓ ready")
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("Working on it.")
	a.Send(escape())
	a.WaitForText("Press Esc again to cancel the turn.")
	a.Proxy.Hold()
	a.Send(escape())
	waitForStatus(a, "Cancelling.")

	a.Type("a")
	a.WaitFor("the typed letter", func(string) bool { return strings.HasPrefix(promptText(t, a.ModelTerm), "a") })

	if got := statusRows(a); !strings.Contains(got, "Cancelling.") {
		t.Errorf("the status rows read %q, want \"Cancelling.\" until the turn ends", got)
	}
	a.Proxy.Release()
	a.WaitForText("Turn ended: cancelled")
	a.WaitForText("✓ ready")
	wantNoLine(t, a, "Cancelling.")
}

func TestKeysWhileAPromptIsQueued(t *testing.T) {
	a, _, _ := workingSession(t)

	queueAPrompt(a, "also check the docs")

	a.WaitForText("Esc take back · PgUp scroll")
}

func TestKeyLineWithAQueuedPrompt(t *testing.T) {
	a, _, _ := workingSession(t)

	queueAPrompt(a, "also check the docs")

	a.WaitForText("Enter send · Ctrl-C take back")
}

func TestKeysWhileReady(t *testing.T) {
	a, _, _ := openSession(t, "", `{"prompts": []}`)

	a.WaitForText("PgUp scroll · Ctrl-O read · Ctrl-X stop")
}

func TestKeysWhileARequestWaits(t *testing.T) {
	a, _, _ := askingSession(t, askScript)

	a.WaitForText("1–2 choose · Esc deny · Tab prompt")
}
