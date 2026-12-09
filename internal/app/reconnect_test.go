package app_test

import (
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"

	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/termtest"
)

func TestNothingIsShownTwiceAfterADroppedConnection(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: `{"prompts": [
		{"steps": [{"reply": "There are two files."}]},
		{"steps": [{"reply": "Now there are three."}]}]}`})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	svc.Prompt(t, id, "list the files")
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Folder: svc.Folder, Proxy: true})
	a.WaitForText("There are two files.")

	a.Proxy.Drop()
	svc.Prompt(t, id, "list them again")

	a.WaitForText("Now there are three.")
	if n := strings.Count(a.Text(), "There are two files."); n != 1 {
		t.Errorf("the screen shows \"There are two files.\" %d times, want once:\n%s", n, a.Text())
	}
	a.WaitFor("the header to say ready", func(screen string) bool {
		return strings.HasPrefix(strings.SplitN(screen, "\n", 4)[2], "✓ ready")
	})
}

func readySessionThroughTheProxy(t *testing.T) (*termtest.App, *termtest.Service) {
	t.Helper()
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: `{"prompts": [{"steps": [{"reply": "Running them."}]}]}`})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Folder: svc.Folder, Proxy: true})
	a.WaitForText("✓ ready")
	return a, svc
}

func TestLostBeforeTheServiceGotThePrompt(t *testing.T) {
	a, svc := readySessionThroughTheProxy(t)
	a.Proxy.DropBefore("session.prompt")
	a.Type("run the tests")
	a.WaitForText("run the tests")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	waitForStatus(a, "Your prompt wasn't sent. It's back in the box.")
	if text := promptText(t, a.ModelTerm); !strings.HasPrefix(text, "run the tests") {
		t.Errorf("the prompt starts %q, want \"run the tests\"", text)
	}
	if prompts := svc.FakeAgentRecord(t).Received("session/prompt"); len(prompts) != 0 {
		t.Errorf("the fake agent received %d prompts, want none", len(prompts))
	}
}

func TestLostAfterTheServiceGotThePrompt(t *testing.T) {
	a, svc := readySessionThroughTheProxy(t)
	a.Proxy.DropAfter("session.prompt")
	a.Type("run the tests")
	a.WaitForText("run the tests")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	a.WaitForText("Running them.")
	a.WaitForText("✓ ready")
	if n := strings.Count(a.Text(), "run the tests"); n != 1 {
		t.Errorf("the screen shows \"run the tests\" %d times, want once:\n%s", n, a.Text())
	}
	if !underLabel(a.Lines(), "you", "run the tests") {
		t.Errorf("\"run the tests\" isn't under \"you\":\n%s", a.Text())
	}
	if text := promptText(t, a.ModelTerm); text != "" {
		t.Errorf("the prompt is %q, want it empty", text)
	}
	if prompts := svc.FakeAgentRecord(t).Received("session/prompt"); len(prompts) != 1 {
		t.Errorf("the fake agent received %d prompts, want 1", len(prompts))
	}
}

func TestASubscriptionThatFailsIsTriedAgain(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: `{"prompts": [{"steps": [{"reply": "Running them."}]}]}`})
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Folder: svc.Folder, Proxy: true})
	a.WaitForText("No sessions yet.")
	a.Proxy.DropBefore("session.subscribe")
	a.Type("run the tests")
	a.WaitForText("run the tests")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	a.WaitForText("Running them.")
	if n := strings.Count(a.Text(), "run the tests"); n != 1 {
		t.Errorf("the screen shows \"run the tests\" %d times, want once:\n%s", n, a.Text())
	}
}

func TestAPromptTheServiceRefuses(t *testing.T) {
	a, svc := readySessionThroughTheProxy(t)
	a.Proxy.Hold()
	svc.StopSession(t, svc.Sessions(t)[0].Session)
	a.Type("run the tests")
	a.WaitForText("run the tests")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	waitForStatus(a, "The session is stopped.")
	if text := promptText(t, a.ModelTerm); !strings.HasPrefix(text, "run the tests") {
		t.Errorf("the prompt starts %q, want \"run the tests\"", text)
	}
	wantNoLine(t, a, "you · queued")
}
