package app_test

import (
	"reflect"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/x/ansi"

	"github.com/ithinkicam/chorale/internal/app"
)

var (
	ctrlX = named('x', tea.ModCtrl)
	cmdC  = named('c', tea.ModSuper)
	cmdX  = named('x', tea.ModSuper)
)

// modelWithTestsSelected returns the app's model at 60 by 20, with "run the
// tests" typed and "tests" selected, driven by Update alone so that each
// key's command can be read.
func modelWithTestsSelected(t *testing.T) tea.Model {
	t.Helper()
	m := modelWithText(t, "run the tests")
	for range 5 {
		m, _ = m.Update(shiftLeft)
	}
	if got := app.StateOf(m).Selected; got != "tests" {
		t.Fatalf("the selection is %q, want %q", got, "tests")
	}
	return m
}

func modelWithText(t *testing.T, text string) tea.Model {
	t.Helper()
	var m tea.Model = app.New(app.Config{})
	m, _ = m.Update(tea.WindowSizeMsg{Width: 60, Height: 20})
	for _, r := range text {
		m, _ = m.Update(tea.KeyPressMsg{Code: r, Text: string(r)})
	}
	if got := app.StateOf(m).Text; got != text {
		t.Fatalf("the prompt is %q, want %q", got, text)
	}
	return m
}

// clipboardWrites runs cmd and returns the text of every clipboard write
// among the messages it produces.
func clipboardWrites(cmd tea.Cmd) []string {
	if cmd == nil {
		return nil
	}
	clipboardMsg := reflect.TypeOf(tea.SetClipboard("")())
	var out []string
	switch msg := cmd().(type) {
	case tea.BatchMsg:
		for _, c := range msg {
			out = append(out, clipboardWrites(c)...)
		}
	default:
		if reflect.TypeOf(msg) == clipboardMsg {
			out = append(out, reflect.ValueOf(msg).String())
		}
	}
	return out
}

func wantOneClipboardWrite(t *testing.T, cmd tea.Cmd, want string) {
	t.Helper()
	if got := clipboardWrites(cmd); len(got) != 1 || got[0] != want {
		t.Errorf("the key set the clipboard to %q, want one write of %q", got, want)
	}
}

func statusRow(m tea.Model) string {
	lines := strings.Split(ansi.Strip(m.View().Content), "\n")
	return strings.TrimSpace(lines[len(lines)-2])
}

func TestCtrlXWithNothingSelectedDoesNothing(t *testing.T) {
	m := modelWithText(t, "run the tests")
	before := app.StateOf(m)

	m, cmd := m.Update(ctrlX)

	if after := app.StateOf(m); !reflect.DeepEqual(after, before) {
		t.Errorf("Ctrl-X changed the prompt to %+v, want it unchanged at %+v", after, before)
	}
	if got := statusRow(m); got != "" {
		t.Errorf("the status row shows %q, want nothing", got)
	}
	if got := clipboardWrites(cmd); len(got) != 0 {
		t.Errorf("Ctrl-X set the clipboard to %q, want no write", got)
	}
}

func TestCmdCCopies(t *testing.T) {
	m := modelWithTestsSelected(t)
	before := app.StateOf(m)

	m, cmd := m.Update(cmdC)

	if after := app.StateOf(m); !reflect.DeepEqual(after, before) {
		t.Errorf("Cmd-C changed the prompt to %+v, want it unchanged at %+v", after, before)
	}
	if got := statusRow(m); got != "Copied." {
		t.Errorf("the status row shows %q, want %q", got, "Copied.")
	}
	wantOneClipboardWrite(t, cmd, "tests")
}

func TestCmdXCuts(t *testing.T) {
	m := modelWithTestsSelected(t)

	m, cmd := m.Update(cmdX)

	if got := app.StateOf(m).Text; got != "run the " {
		t.Errorf("the prompt is %q, want %q", got, "run the ")
	}
	if got := statusRow(m); got != "Cut." {
		t.Errorf("the status row shows %q, want %q", got, "Cut.")
	}
	wantOneClipboardWrite(t, cmd, "tests")
	m, _ = m.Update(undo)
	if got := app.StateOf(m).Text; got != "run the tests" {
		t.Errorf("after one Ctrl-Z, the prompt is %q, want %q", got, "run the tests")
	}
}

func typeInto(m tea.Model, text string) tea.Model {
	for _, r := range text {
		m, _ = m.Update(tea.KeyPressMsg{Code: r, Text: string(r)})
	}
	return m
}

func TestCtrlXWithNothingSelectedKeepsTheUndoGroup(t *testing.T) {
	m := modelWithText(t, "run the te")

	m, _ = m.Update(ctrlX)
	m = typeInto(m, "sts")
	m, _ = m.Update(undo)

	if got := app.StateOf(m).Text; got != "run the " {
		t.Errorf("after one Ctrl-Z, the prompt is %q, want %q", got, "run the ")
	}
}

func TestCtrlXWithNothingSelectedKeepsTheRememberedColumn(t *testing.T) {
	m := modelWithText(t, "abcdef")
	m, _ = m.Update(newLine)
	m = typeInto(m, "ab")
	m, _ = m.Update(newLine)
	m = typeInto(m, "abcdef")
	m, _ = m.Update(up)

	m, _ = m.Update(ctrlX)
	m, _ = m.Update(up)

	if got := app.StateOf(m).Caret; got != len("abcdef") {
		t.Errorf("after Up, Ctrl-X and Up, the insertion point is at %d, want %d, the end of the first row", got, len("abcdef"))
	}
}
