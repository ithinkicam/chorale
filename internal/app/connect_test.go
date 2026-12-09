package app_test

import (
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	tea "charm.land/bubbletea/v2"

	"github.com/ithinkicam/chorale/internal/fakeagent"
	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/termtest"
)

var screen60x20 = termtest.Options{Width: 60, Height: 20}

func TestOnlyAStoppedSession(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	svc.StopSession(t, id)

	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20})

	a.WaitForText("No session is running.")
	if strings.Contains(a.Text(), "No sessions yet.") {
		t.Errorf("the screen shows \"No sessions yet.\" as well:\n%s", a.Text())
	}
}

func statusLine(a *termtest.App) string {
	lines := a.Lines()
	return strings.TrimSpace(lines[len(lines)-2])
}

func TestNoSessionAtAll(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{})

	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20})

	a.WaitForText("No sessions yet.")
	if status := statusLine(a); status != "" {
		t.Errorf("the status row is %q, want it empty", status)
	}
}

// statusWords joins the status rows with single spaces. They are the rows between the
// prompt's one empty text row and the key line.
func statusWords(t *testing.T, a *termtest.App) string {
	t.Helper()
	lines := a.Lines()
	label := labelRow(t, lines)
	var words []string
	for _, line := range lines[label+2 : len(lines)-1] {
		if strings.TrimSpace(line) != "" {
			words = append(words, strings.TrimSpace(line))
		}
	}
	return strings.Join(words, " ")
}

func TestAServiceThatDoesntAnswer(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{NotListening: true})
	dir, err := os.MkdirTemp("/tmp", "ch-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) }) // a leftover temporary folder is harmless
	socket := filepath.Join(dir, "mute.sock")
	ln, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() }) // the test is over with it
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			t.Cleanup(func() { _ = conn.Close() }) // the test is over with it
		}
	}()

	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Socket: socket})

	a.WaitForText("Connecting to the Chorale service.")
	a.WaitForWithin(7*time.Second, "the message that the service didn't answer", func(string) bool {
		return statusWords(t, a) == "The Chorale service didn't answer within 5 seconds. Trying again."
	})
	if !strings.Contains(a.Text(), "The Chorale service isn't running.") || strings.Contains(a.Text(), "No sessions yet.") {
		t.Errorf("the list should say the service isn't running, and not that there are no sessions:\n%s", a.Text())
	}
	assertViewFits(t, a.ModelTerm, 60, 20)
}

// underLabel reports whether a row holding only label is followed by a row holding text.
func underLabel(lines []string, label, text string) bool {
	for i, line := range lines[:len(lines)-1] {
		if strings.TrimSpace(line) == label && strings.Contains(lines[i+1], text) {
			return true
		}
	}
	return false
}

func TestOpeningARunningSession(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{
		Script: `{"prompts": [{"steps": [{"reply": "There are two files."}]}]}`,
	})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	svc.Prompt(t, id, "list the files")
	svc.WaitForState(t, id, service.StateReady)

	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20})

	a.WaitForText("There are two files.")
	lines := a.Lines()
	if !underLabel(lines, "you", "list the files") {
		t.Errorf("the screen doesn't show \"list the files\" under \"you\":\n%s", a.Text())
	}
	if !underLabel(lines, "claude", "There are two files.") {
		t.Errorf("the screen doesn't show \"There are two files.\" under \"claude\":\n%s", a.Text())
	}
}

func TestStartingTheServiceWhenNoneIsRunning(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{NotListening: true})
	starter := svc.Starter(t)
	starter.Hold()

	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Starter: starter})

	a.WaitForText("Starting the Chorale service.")
	starter.Release()
	a.WaitForText("No sessions yet.")
	if starter.Calls() != 1 {
		t.Errorf("the service was started %d times, want once", starter.Calls())
	}
}

func TestAServiceThatCantBeStarted(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{NotListening: true})
	starter := svc.Starter(t)
	starter.FailWith("the adapter isn't at /opt/chorale/claude-agent-acp. Run make adapters in the Chorale repo.")
	starter.Hold()

	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Starter: starter})
	a.WaitForText("Starting the Chorale service.")
	a.Type("keep me")
	a.WaitForText("keep me")
	starter.Release()

	want := "The Chorale service couldn't be started: the adapter isn't at /opt/chorale/claude-agent-acp. Run make adapters in the Chorale repo. Trying again."
	a.WaitForWithin(5*time.Second, "the reason the service couldn't be started", func(string) bool {
		return statusWords(t, a) == want
	})
	for _, line := range a.Lines() {
		if w := len([]rune(line)); w > 60 {
			t.Errorf("a row is %d columns wide, over 60: %q", w, line)
		}
	}
	if !strings.Contains(a.Text(), "keep me") {
		t.Errorf("the prompt wasn't kept:\n%s", a.Text())
	}
	a.WaitForWithin(5*time.Second, "a second try", func(string) bool { return starter.Calls() >= 2 })
}

func TestStartingASessionWithTheFirstPrompt(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{
		Script: `{"prompts": [{"steps": [{"reply": "Running them now."}]}]}`,
	})
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20})
	a.WaitForText("No sessions yet.")
	a.Type("run the tests")
	a.WaitForText("run the tests")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	a.WaitForText("Running them now.")
	sessions := svc.Sessions(t)
	if len(sessions) != 1 || sessions[0].Folder != svc.Folder {
		t.Errorf("the service holds %v, want one session in %s", sessions, svc.Folder)
	}
	prompts := svc.FakeAgentRecord(t).Received("session/prompt")
	if len(prompts) != 1 || !strings.Contains(string(prompts[0].Params), "run the tests") {
		t.Errorf("the fake agent received %d prompts %v, want one holding \"run the tests\"", len(prompts), prompts)
	}
}

func TestHeaderWhileStarting(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: `{"initialize": [{"pause": "3s"}]}`})
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20})
	a.WaitForText("No sessions yet.")
	a.Type("hello")
	a.WaitForText("hello")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	a.WaitForText("you · queued")
	if lines := a.Lines(); !strings.Contains(lines[2], "… starting") {
		t.Errorf("the header's state row reads %q, want it to show \"… starting\":\n%s", lines[2], a.Text())
	}
	if !underLabel(a.Lines(), "you · queued", "hello") {
		t.Errorf("the screen doesn't show \"hello\" under \"you · queued\":\n%s", a.Text())
	}
}

func TestStartingInAnUntrustedFolder(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{Untrusted: true})
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20})
	a.WaitForText("No sessions yet.")
	a.Type("hello")
	a.WaitForText("hello")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	a.WaitForWithin(5*time.Second, "the service's message about the untrusted folder", func(string) bool {
		return strings.Contains(statusWords(t, a), "hasn't trusted")
	})
	for _, line := range a.Lines() {
		if w := len([]rune(line)); w > 60 {
			t.Errorf("a row is %d columns wide, over 60: %q", w, line)
		}
	}
	lines := a.Lines()
	label := labelRow(t, lines)
	if got := strings.TrimSpace(lines[label+1]); got != "hello" {
		t.Errorf("the prompt reads %q, want \"hello\":\n%s", got, a.Text())
	}
}

func TestTheFirstPromptComesBackWhenTheSessionFails(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{LoggedOut: true})
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20})
	a.WaitForText("No sessions yet.")
	a.Type("hello")
	a.WaitForText("hello")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	a.WaitForText("Your prompt wasn't sent. It's back in the box.")
	if !strings.Contains(a.Lines()[2], "✗ failed") {
		t.Errorf("the header's state row reads %q, want \"✗ failed\":\n%s", a.Lines()[2], a.Text())
	}
	lines := a.Lines()
	if got := strings.TrimSpace(lines[labelRow(t, lines)+1]); got != "hello" {
		t.Errorf("the prompt reads %q, want \"hello\":\n%s", got, a.Text())
	}
	if rec, err := fakeagent.ReadRecord(svc.Record); err == nil && len(rec.Received("session/prompt")) > 0 {
		t.Errorf("the fake agent received a prompt, want none")
	}
}

func TestSendingOnceTheServiceIsUp(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{NotListening: true})
	starter := svc.Starter(t)
	starter.Hold()
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Starter: starter})
	a.WaitForText("Starting the Chorale service.")
	a.Type("hello")
	a.WaitForText("hello")
	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	starter.Release()

	a.WaitFor("the transcript to hold \"hello\" under \"you\"", func(string) bool {
		return underLabel(a.Lines(), "you", "hello")
	})
	sessions := svc.Sessions(t)
	if len(sessions) != 1 || sessions[0].Folder != svc.Folder {
		t.Errorf("the service holds %v, want one session in %s", sessions, svc.Folder)
	}
}

func TestTryingAgainStaysStill(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{NotListening: true})
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20})
	a.WaitForText("The Chorale service isn't running.")
	time.Sleep(500 * time.Millisecond)
	before := len(a.Written())

	time.Sleep(5 * time.Second)

	if written := a.Written()[before:]; len(written) != 0 {
		t.Errorf("chorale wrote %d bytes in 5 seconds with nothing changing, want none: %q", len(written), written)
	}
}

func TestASessionInAnotherFolder(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)

	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Folder: t.TempDir()})

	a.WaitForText("another folder")
	if second := a.Lines()[1]; !strings.HasPrefix(second, "claude · another folder ·") || !strings.HasSuffix(second, filepath.Base(svc.Folder)) {
		t.Errorf("the second line reads %q, want it to start with \"claude · another folder ·\" and end with %q", second, filepath.Base(svc.Folder))
	}
	want := "This session runs in another folder: " + svc.Folder + ". Prompts go there."
	if got := strings.ReplaceAll(statusWords(t, a), " ", ""); got != strings.ReplaceAll(want, " ", "") {
		t.Errorf("the status rows read %q, want %q, apart from spaces where it wraps", statusWords(t, a), want)
	}
	if words := statusWords(t, a); !strings.HasPrefix(words, "This session runs in another folder:") || !strings.HasSuffix(words, "Prompts go there.") {
		t.Errorf("the status rows read %q, want them to start with \"This session runs in another folder:\" and end with \"Prompts go there.\"", words)
	}
}

func TestALongMessageAt60Columns(t *testing.T) {
	long := t.TempDir()
	for len(long) < 120 {
		long = filepath.Join(long, "a-folder-with-a-long-name")
	}
	long = long[:120]
	if err := os.MkdirAll(long, 0o700); err != nil {
		t.Fatal(err)
	}
	svc := termtest.StartService(t, termtest.ServiceOptions{Folder: long})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)

	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Folder: t.TempDir()})

	a.WaitForText("another folder")
	want := "This session runs in another folder: " + svc.Folder + ". Prompts go there."
	if got := strings.ReplaceAll(statusWords(t, a), " ", ""); got != strings.ReplaceAll(want, " ", "") {
		t.Errorf("the status rows read %q, want the whole message %q, apart from spaces where it wraps", statusWords(t, a), want)
	}
	for _, line := range a.Lines() {
		if w := len([]rune(line)); w > 60 {
			t.Errorf("a row is %d columns wide, over 60: %q", w, line)
		}
	}
}
