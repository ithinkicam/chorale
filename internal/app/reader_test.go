package app_test

import (
	"strconv"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
)

func ctrlO() tea.KeyPressMsg { return tea.KeyPressMsg{Code: 'o', Mod: tea.ModCtrl} }

func TestReadingACommandsWholeOutput(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`
		{"tool_call": {"id": "c1", "title": "seq 10", "kind": "execute", "status": "completed",
			"content": [{"type": "content", "content": {"type": "text", "text": "`+"```console"+`\n1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n`+"```"+`"}}]}}`))
	svc.Prompt(t, id, "count")
	a.WaitForText("Ctrl-O shows all")

	a.Send(ctrlO())

	a.WaitForText("Tool call 1 of 1")
	lines := a.Lines()
	if !strings.Contains(lines[0], "Tool call 1 of 1") || !strings.Contains(lines[0], "✓ done") {
		t.Errorf("the first line reads %q, want \"Tool call 1 of 1\" and \"✓ done\"", lines[0])
	}
	for _, want := range []string{"1", "2", "3", "4", "5", "6", "7", "8", "9", "10"} {
		found := false
		for _, line := range lines {
			found = found || strings.TrimSpace(line) == want
		}
		if !found {
			t.Errorf("the screen doesn't show %q on a line of its own:\n%s", want, a.Text())
		}
	}
	if x, y, visible := a.Screen().Cursor(); !visible || x != 0 || y != 0 {
		t.Errorf("the cursor is at column %d, row %d (visible %v), want the first line", x+1, y+1, visible)
	}
}

func TestMovingBetweenToolCallsInTheReader(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`
		{"tool_call": {"id": "c1", "title": "first", "kind": "other", "status": "completed"}},
		{"tool_call": {"id": "c2", "title": "second", "kind": "other", "status": "completed"}}`))
	svc.Prompt(t, id, "go")
	a.WaitForText("second")
	a.Send(ctrlO())
	a.WaitForText("Tool call 2 of 2")

	a.Send(tea.KeyPressMsg{Code: tea.KeyLeft})

	a.WaitForText("Tool call 1 of 2")
	if !strings.Contains(a.Lines()[0], "Tool call 1 of 2") {
		t.Errorf("the first line reads %q, want \"Tool call 1 of 2\"", a.Lines()[0])
	}
	wantLines(t, a, "first")
	wantNoLine(t, a, "second")
}

func TestClosingTheReader(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`{"tool_call": {"id": "c1", "title": "first", "kind": "other", "status": "completed"}}`))
	svc.Prompt(t, id, "go")
	a.WaitForText("first")
	a.Send(ctrlO())
	a.WaitForText("Tool call 1 of 1")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEscape})

	a.WaitForText("▸ Prompt")
	if !strings.Contains(a.Lines()[2], "✓ ready") {
		t.Errorf("the header's third line reads %q, want \"✓ ready\"", a.Lines()[2])
	}
	wantNoLine(t, a, "Tool call 1 of 1")
}

func TestCtrlOWithNothingToRead(t *testing.T) {
	a, _, _ := openSession(t, "", toolScript(`{"reply": "hi"}`))

	a.Send(ctrlO())

	a.WaitForText("There's no tool call to read yet.")
	wantLines(t, a, "▸ Prompt")
}

func hasLine(a interface{ Lines() []string }, want string) bool {
	for _, line := range a.Lines() {
		if strings.TrimSpace(line) == want {
			return true
		}
	}
	return false
}

func TestScrollingTheReader(t *testing.T) {
	var numbers []string
	for i := 1; i <= 40; i++ {
		numbers = append(numbers, strconv.Itoa(i))
	}
	a, svc, id := openSession(t, "", toolScript(`
		{"tool_call": {"id": "c1", "title": "seq 40", "kind": "execute", "status": "completed",
			"content": [{"type": "content", "content": {"type": "text", "text": "`+strings.Join(numbers, `\n`)+`"}}]}}`))
	svc.Prompt(t, id, "count")
	a.WaitForText("Ctrl-O shows all")
	a.Send(ctrlO())
	a.WaitForText("Tool call 1 of 1")
	if !hasLine(a, "1") || hasLine(a, "40") {
		t.Fatalf("the reader should open on the start of the output:\n%s", a.Text())
	}

	a.Send(tea.KeyPressMsg{Code: tea.KeyDown}) // the title is the first row that scrolls off
	a.Send(tea.KeyPressMsg{Code: tea.KeyDown})
	a.WaitFor("line 1 scrolled off", func(screen string) bool { return !strings.Contains("\n"+screen, "\n    1\n") })
	if !hasLine(a, "2") {
		t.Errorf("after Down the screen doesn't show 2:\n%s", a.Text())
	}
	a.Send(tea.KeyPressMsg{Code: tea.KeyPgDown})
	a.Send(tea.KeyPressMsg{Code: tea.KeyPgDown})
	a.WaitFor("40 on a line of its own", func(screen string) bool { return strings.Contains("\n"+screen+"\n", "\n    40\n") })
	a.Send(tea.KeyPressMsg{Code: tea.KeyPgUp})
	a.Send(tea.KeyPressMsg{Code: tea.KeyPgUp})
	a.Send(tea.KeyPressMsg{Code: tea.KeyUp})
	a.WaitFor("the top again", func(screen string) bool { return strings.Contains("\n"+screen, "\n    1\n") })
	if hasLine(a, "40") {
		t.Errorf("back at the top the screen still shows 40:\n%s", a.Text())
	}
	if !strings.Contains(a.Lines()[0], "Tool call 1 of 1") {
		t.Errorf("the first line reads %q, want the header to stay", a.Lines()[0])
	}
}

func TestCtrlOClosesTheReader(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`{"tool_call": {"id": "c1", "title": "first", "kind": "other", "status": "completed"}}`))
	svc.Prompt(t, id, "go")
	a.WaitForText("first")
	a.Send(ctrlO())
	a.WaitForText("Tool call 1 of 1")

	a.Send(ctrlO())

	a.WaitForText("▸ Prompt")
	wantNoLine(t, a, "Tool call 1 of 1")
}
