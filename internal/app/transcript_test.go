package app_test

import (
	"os"
	"path/filepath"
	"strconv"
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

// toolScript is a fake agent script whose one prompt reports the given steps, then ends the turn.
func toolScript(steps string) string {
	return `{"prompts": [{"steps": [` + steps + `]}]}`
}

func wantLines(t *testing.T, a *termtest.App, wanted ...string) {
	t.Helper()
	for _, want := range wanted {
		found := false
		for _, line := range a.Lines() {
			found = found || strings.Contains(line, want)
		}
		if !found {
			t.Errorf("the screen doesn't show %q:\n%s", want, a.Text())
		}
	}
}

func wantNoLine(t *testing.T, a *termtest.App, unwanted string) {
	t.Helper()
	if strings.Contains(a.Text(), unwanted) {
		t.Errorf("the screen shows %q, want it not to:\n%s", unwanted, a.Text())
	}
}

func TestAToolCallThatFinishes(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`
		{"tool_call": {"id": "c1", "title": "pytest tests", "kind": "execute", "status": "in_progress"}},
		{"tool_update": {"id": "c1", "status": "completed"}}`))

	svc.Prompt(t, id, "run the tests")

	a.WaitForText("✓ done run pytest tests")
	wantNoLine(t, a, "▸ running")
	if n := strings.Count(a.Text(), "pytest tests"); n != 1 {
		t.Errorf("the screen shows the tool call %d times, want once:\n%s", n, a.Text())
	}
}

func TestAToolCallThatIsRunning(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`
		{"tool_call": {"id": "c1", "title": "pytest tests", "kind": "execute", "status": "in_progress"}},
		{"pause": "5s"}`))

	svc.PromptWithoutWaiting(t, id, "run the tests")

	a.WaitForText("▸ running run pytest tests")
}

func TestAPendingToolCall(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`
		{"tool_call": {"id": "c1", "title": "go.mod", "kind": "read", "status": "pending"}},
		{"pause": "5s"}`))

	svc.PromptWithoutWaiting(t, id, "read it")

	a.WaitForText("○ pending read go.mod")
}

func TestAToolCallThatFails(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`
		{"tool_call": {"id": "c1", "title": "notes.txt", "kind": "read", "status": "failed"}}`))

	svc.Prompt(t, id, "read it")

	a.WaitForText("✗ failed read notes.txt")
}

func TestATitleThatNamesItsKind(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`
		{"tool_call": {"id": "c1", "title": "Edit notes.txt", "kind": "edit", "status": "completed"}},
		{"tool_call": {"id": "c2", "title": "Approve Plan", "kind": "switch_mode", "status": "completed"}}`))

	svc.Prompt(t, id, "go")

	a.WaitForText("✓ done switch mode Approve Plan")
	wantLines(t, a, "✓ done Edit notes.txt")
	wantNoLine(t, a, "edit Edit")
}

func TestACommandsTitleIsShownAsItRuns(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript("{\"tool_call\": {\"id\": \"c1\", \"title\": \"rm `cat my_files.txt`\", \"kind\": \"execute\", \"status\": \"completed\"}}"))

	svc.Prompt(t, id, "go")

	a.WaitForText("✓ done run rm `cat my_files.txt`")
}

func TestALongCommandsTitle(t *testing.T) {
	var title []string
	for i := 1; i <= 10; i++ {
		title = append(title, "echo "+strconv.Itoa(i))
	}
	a, svc, id := openSession(t, "", toolScript(`{"tool_call": {"id": "c1", "title": "`+strings.Join(title, `\n`)+`", "kind": "execute", "status": "completed"}}`))

	svc.Prompt(t, id, "go")

	a.WaitForText("… 8 more lines · Ctrl-O shows all")
	wantLines(t, a, "echo 1", "echo 2")
	wantNoLine(t, a, "echo 3")
}

func TestASessionThatFailsDuringATurn(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`{"exit": 3}`))

	svc.PromptWithoutWaiting(t, id, "go")

	a.WaitForText("✗ failed")
	if !strings.Contains(a.Lines()[2], "✗ failed") {
		t.Errorf("the header's third line reads %q, want \"✗ failed\"", a.Lines()[2])
	}
	a.WaitForText("✗ The session failed.")
	lines := a.Lines()
	var tail []string
	for i, line := range lines {
		if strings.Contains(line, "✗ The session failed.") {
			for _, row := range lines[i:] {
				if strings.HasPrefix(row, "─") {
					break
				}
				if text := strings.TrimSpace(row); text != "" {
					tail = append(tail, text)
				}
			}
		}
	}
	got := strings.Join(tail, " ")
	if !strings.HasPrefix(got, "✗ The session failed.") || !strings.Contains(got, "Claude Code stopped unexpectedly with exit code 3") {
		t.Errorf("the transcript's last lines read %q, want the failure note and the service's message about exit code 3", got)
	}
	for _, line := range lines {
		if w := len([]rune(line)); w > 60 {
			t.Errorf("a row is %d columns wide, over 60: %q", w, line)
		}
	}
}

func TestAPlanThatProgresses(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`
		{"plan": [{"content": "write the test", "priority": "high", "status": "in_progress"}, {"content": "run it", "priority": "medium", "status": "pending"}, {"content": "tidy up", "priority": "low", "status": "pending"}]},
		{"plan": [{"content": "write the test", "priority": "high", "status": "completed"}, {"content": "run it", "priority": "medium", "status": "in_progress"}, {"content": "tidy up", "priority": "low", "status": "pending"}]}`))

	svc.Prompt(t, id, "go")

	a.WaitForText("○ tidy up")
	wantLines(t, a, "✓ write the test", "▸ run it")
	if n := strings.Count(a.Text(), "write the test"); n != 1 {
		t.Errorf("the screen shows \"write the test\" %d times, want once:\n%s", n, a.Text())
	}
}

func TestATurnThatEndsInAnError(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`{"error": {"message": "Usage limit reached"}}`))

	svc.Prompt(t, id, "hello")

	a.WaitForText("Turn ended: error. Usage limit reached")
}

func TestAFinishedTurnAddsNothing(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`{"reply": "Done."}`))

	svc.Prompt(t, id, "hello")

	a.WaitForText("Done.")
	wantNoLine(t, a, "Turn ended")
}

func TestSessionScreenAt120By30(t *testing.T) {
	var words []string
	for len(strings.Join(words, " ")) < 196 {
		words = append(words, "wordy")
	}
	reply := strings.Join(words, " ")
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: toolScript(`{"reply": "` + reply + `"}`)})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: termtest.Options{Width: 120, Height: 30}, Folder: svc.Folder})
	a.WaitForText("✓ ready")

	svc.Prompt(t, id, "talk")

	a.WaitForText("wordy")
	var rows []string
	for _, line := range a.Lines() {
		if strings.Contains(line, "wordy") {
			rows = append(rows, strings.TrimSpace(line))
		}
	}
	if len(rows) != 2 {
		t.Fatalf("the reply is on %d rows, want 2 at 120 columns:\n%s", len(rows), a.Text())
	}
	if w := len([]rune(rows[0])); w < 100 || w > 118 {
		t.Errorf("the reply's first row is %d columns wide, want it to fill most of 120", w)
	}
	for _, line := range a.Lines() {
		if w := len([]rune(line)); w > 120 {
			t.Errorf("a row is %d columns wide, over 120: %q", w, line)
		}
	}
}

// below reports whether the row after the first row that holds text holds next, and so on for rest.
func below(lines []string, text string, rest ...string) bool {
	for i, line := range lines {
		if !strings.Contains(line, text) {
			continue
		}
		ok := len(lines) > i+len(rest)
		for j, want := range rest {
			ok = ok && i+1+j < len(lines) && strings.TrimSpace(lines[i+1+j]) == want
		}
		return ok
	}
	return false
}

func TestAnEditsDiffUnderItsToolCall(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`
		{"tool_call": {"id": "c1", "title": "Edit notes.txt", "kind": "edit", "status": "completed",
			"content": [{"type": "diff", "path": "/p/notes.txt", "oldText": "a\nb\n", "newText": "a\nc\n"}]}}`))

	svc.Prompt(t, id, "edit it")

	a.WaitForText("+ c")
	if !below(a.Lines(), "✓ done Edit notes.txt", "- b", "+ c") {
		t.Errorf("below \"✓ done Edit notes.txt\" the screen doesn't show \"- b\" and then \"+ c\":\n%s", a.Text())
	}
	wantNoLine(t, a, "- a")
	wantNoLine(t, a, "+ a")
}

func TestADiffWithoutOldTextOnScreen(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`
		{"tool_call": {"id": "c1", "title": "Write notes.txt", "kind": "edit", "status": "completed",
			"content": [{"type": "diff", "path": "/p/notes.txt", "newText": "hello\n"}]}}`))

	svc.Prompt(t, id, "write it")

	a.WaitForText("+ hello")
	if !below(a.Lines(), "✓ done edit Write notes.txt", "(no old text given)", "+ hello") {
		t.Errorf("below \"✓ done edit Write notes.txt\" the screen doesn't show \"(no old text given)\" and then \"+ hello\":\n%s", a.Text())
	}
	wantNoLine(t, a, "new file")
}

func TestACommandsOutputUnderItsToolCall(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`
		{"tool_call": {"id": "c1", "title": "seq 10", "kind": "execute", "status": "completed",
			"content": [{"type": "content", "content": {"type": "text", "text": "`+"```console"+`\n1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n`+"```"+`"}}]}}`))

	svc.Prompt(t, id, "count")

	a.WaitFor("the note and the last four rows", func(screen string) bool {
		return below(strings.Split(screen, "\n"), "✓ done run seq 10", "… 6 more lines · Ctrl-O shows all", "7", "8", "9", "10")
	})
	if !below(a.Lines(), "✓ done run seq 10", "… 6 more lines · Ctrl-O shows all", "7", "8", "9", "10") {
		t.Errorf("below \"✓ done run seq 10\" the screen doesn't show the note and then 7 to 10:\n%s", a.Text())
	}
	wantNoLine(t, a, "```")
}

func TestContentChoraleCantShow(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`
		{"tool_call": {"id": "c1", "title": "screenshot", "kind": "execute", "status": "completed",
			"content": [{"type": "content", "content": {"type": "image", "data": "aGk=", "mimeType": "image/png"}}]}}`))

	svc.Prompt(t, id, "look")

	a.WaitForText("(Chorale can't show this image)")
}
