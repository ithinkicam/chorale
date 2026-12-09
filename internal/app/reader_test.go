package app_test

import (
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
