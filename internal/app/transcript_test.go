package app_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/termtest"
)

// openSession starts a service whose fake agent follows script, starts a session in a trusted
// folder, and returns the app showing it once the header says it is ready.
func openSession(t *testing.T, folder, script string) (*termtest.App, *termtest.Service, string) {
	t.Helper()
	opts := termtest.ServiceOptions{Script: script}
	if folder != "" {
		path := filepath.Join(t.TempDir(), folder)
		if err := os.MkdirAll(path, 0o700); err != nil {
			t.Fatal(err)
		}
		opts.Folder = path
	}
	svc := termtest.StartService(t, opts)
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Folder: svc.Folder})
	a.WaitForText("✓ ready")
	return a, svc, id
}

func TestHeaderOfAWorkingSession(t *testing.T) {
	a, svc, id := openSession(t, "commonplace-code", `{"prompts": [{"steps": [{"pause": "5s"}]}]}`)

	svc.PromptWithoutWaiting(t, id, "go")

	a.WaitForText("♪ working")
	lines := a.Lines()
	if !strings.Contains(lines[0], "commonplace-code") {
		t.Errorf("the first line reads %q, want it to show \"commonplace-code\"", lines[0])
	}
	if !strings.HasPrefix(lines[1], "claude ·") || !strings.HasSuffix(lines[1], "commonplace-code") {
		t.Errorf("the second line reads %q, want it to start with \"claude ·\" and end with \"commonplace-code\"", lines[1])
	}
	if !strings.Contains(lines[2], "♪ working") {
		t.Errorf("the third line reads %q, want it to show \"♪ working\"", lines[2])
	}
}

func TestAReplyArrivingInChunks(t *testing.T) {
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [{"reply": "There are "}, {"reply": "two files."}]}]}`)

	svc.Prompt(t, id, "list the files")

	a.WaitForText("two files.")
	if !underLabel(a.Lines(), "claude", "There are two files.") {
		t.Errorf("the screen doesn't show \"There are two files.\" on one line under \"claude\":\n%s", a.Text())
	}
}

func TestALongReplyWraps(t *testing.T) {
	words := strings.Repeat("wordy ", 5) + strings.Repeat("alpha beta gamma delta epsilon zeta ", 4)
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [{"reply": "`+strings.TrimSpace(words)+`"}]}]}`)

	svc.Prompt(t, id, "talk")

	a.WaitForText("epsilon")
	for _, line := range a.Lines() {
		if w := len([]rune(line)); w > 60 {
			t.Errorf("a row is %d columns wide, over 60: %q", w, line)
		}
	}
	for _, word := range strings.Fields(words) {
		found := false
		for _, line := range a.Lines() {
			for _, got := range strings.Fields(line) {
				found = found || got == word
			}
		}
		if !found {
			t.Errorf("the word %q isn't whole on one line:\n%s", word, a.Text())
		}
	}
}

func TestAReplyKeepsItsLineBreaks(t *testing.T) {
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [{"reply": "Steps:\n  one\n  two"}]}]}`)

	svc.Prompt(t, id, "list the steps")

	a.WaitForText("two")
	lines := a.Lines()
	for i, line := range lines {
		if strings.TrimRight(line, " ") == "  Steps:" && len(lines) > i+2 {
			if strings.TrimRight(lines[i+1], " ") != "    one" || strings.TrimRight(lines[i+2], " ") != "    two" {
				t.Errorf("the lines under \"Steps:\" read %q and %q, want \"    one\" and \"    two\"", lines[i+1], lines[i+2])
			}
			return
		}
	}
	t.Errorf("the screen doesn't show \"Steps:\" on a line of its own:\n%s", a.Text())
}

func TestThoughtsAreNotShown(t *testing.T) {
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [{"thought": "maybe ls"}, {"reply": "Done."}]}]}`)

	svc.Prompt(t, id, "list the files")

	a.WaitForText("Done.")
	if strings.Contains(a.Text(), "maybe ls") {
		t.Errorf("the screen shows the thought:\n%s", a.Text())
	}
}

func TestEscapeSequencesInAReplyAreRemoved(t *testing.T) {
	script := `{"prompts": [{"steps": [{"reply": "safe"}, {"reply": "\u001b]52;c;ZXZpbA==\u0007"}, {"reply": "\u001b[31m"}, {"reply": "\u202e"}, {"reply": "text"}]}]}`
	a, svc, id := openSession(t, "", script)
	before := len(a.Written())

	svc.Prompt(t, id, "hello")

	a.WaitForText("safetext")
	written := string(a.Written()[before:])
	for _, bad := range []string{"\x1b]52", "\x1b[31m", "\u202e"} {
		if strings.Contains(written, bad) {
			t.Errorf("chorale wrote %q, which holds %q", written, bad)
		}
	}
}
