package app_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"

	sessionscreen "github.com/ithinkicam/chorale/internal/screens/session"
	"github.com/ithinkicam/chorale/internal/termtest"
)

// keyPress builds the key press for a name in the key table's spelling.
func keyPress(name string) tea.KeyPressMsg {
	parts := strings.Split(name, "+")
	var press tea.KeyPressMsg
	for _, mod := range parts[:len(parts)-1] {
		switch mod {
		case "ctrl":
			press.Mod |= tea.ModCtrl
		case "shift":
			press.Mod |= tea.ModShift
		case "super":
			press.Mod |= tea.ModSuper
		}
	}
	last := parts[len(parts)-1]
	codes := map[string]rune{
		"tab": tea.KeyTab, "esc": tea.KeyEscape, "up": tea.KeyUp, "down": tea.KeyDown, "left": tea.KeyLeft,
		"right": tea.KeyRight, "enter": tea.KeyEnter, "pgup": tea.KeyPgUp, "pgdown": tea.KeyPgDown,
	}
	if code, ok := codes[last]; ok {
		press.Code = code
	} else {
		press.Code = []rune(last)[0]
		if press.Mod == 0 {
			press.Text = last
		}
	}
	return press
}

// inState opens a session in the state the key table names, and returns it with the keys that
// bring a key's own state about.
func inState(t *testing.T, state string) *termtest.App {
	t.Helper()
	switch state {
	case sessionscreen.AskingState:
		a, _, _ := askingSession(t, optionsScript("one", "two", "three", "four", "five", "six", "seven", "eight", "nine"))
		return a
	case sessionscreen.TurnState:
		gate := filepath.Join(t.TempDir(), "gate")
		t.Cleanup(func() { _ = os.WriteFile(gate, nil, 0o600) }) // lets the fake agent finish
		a, svc, id := openSession(t, "", `{"prompts": [{"steps": [{"reply": "Working."}, {"wait_for_file": "`+gate+`"}]}]}`)
		svc.PromptWithoutWaiting(t, id, "go")
		a.WaitForText("Working.")
		return a
	case sessionscreen.ReaderState:
		a, svc, id := openSession(t, "", toolScript(`
			{"tool_call": {"id": "c1", "title": "first", "kind": "other", "status": "completed"}},
			{"tool_call": {"id": "c2", "title": "second", "kind": "other", "status": "completed"}}`))
		svc.Prompt(t, id, "go")
		a.WaitForText("second")
		a.Send(ctrlO())
		a.WaitForText("Tool call 2 of 2")
		return a
	case sessionscreen.LongState, sessionscreen.ScrolledState:
		a, svc, id := openSession(t, "", toolScript(`{"reply": "`+replyOf(70)+`"}`))
		svc.Prompt(t, id, "go")
		a.WaitFor("the end of the reply", func(screen string) bool { return strings.Contains(screen, "row 70") })
		return a
	case sessionscreen.ToolCallState:
		a, svc, id := openSession(t, "", toolScript(`{"tool_call": {"id": "c1", "title": "first", "kind": "other", "status": "completed"}}`))
		svc.Prompt(t, id, "go")
		a.WaitForText("first")
		return a
	case sessionscreen.SelectionState:
		a, _, _ := openSession(t, "", "")
		a.Type("abc")
		a.WaitForText("abc")
		a.Send(keyPress("ctrl+shift+a"))
		return a
	}
	a, _, _ := openSession(t, "", "")
	return a
}

// before are the keys that put a key's state in the place the key acts from.
var before = map[string][]string{
	"up":     {"down"},
	"right":  {"left"},
	"pgdown": {"pgup"},

	"shift+pgdown": {"pgup"},
}

// after says what the screen must show once a key has acted, where changing at all is too little:
// a key the app ignores still takes focus out of the permission box.
var after = func() map[string]func(screen string) bool {
	waiting := func(screen string) bool { return strings.Contains(screen, "⚑ Claude asks permission") }
	focused := func(option string) func(string) bool {
		return func(screen string) bool { return strings.Contains(screen, "▶ "+option+" ") }
	}
	checks := map[string]func(string) bool{
		"tab":   func(screen string) bool { return strings.Contains(screen, "▸ Prompt") },
		"down":  focused("2"),
		"up":    focused("1"),
		"enter": func(screen string) bool { return !waiting(screen) },
	}
	for _, n := range []string{"1", "2", "3", "4", "5", "6", "7", "8", "9"} {
		checks[n] = func(screen string) bool { return !waiting(screen) || focused(n)(screen) }
	}
	return checks
}()

func TestEveryKeyOnTheSessionScreenChangesWhatItsStateSays(t *testing.T) {
	for _, key := range sessionscreen.Keys {
		t.Run(key.Name, func(t *testing.T) {
			a := inState(t, key.State)
			for _, name := range before[key.Name] {
				screen := a.Text()
				a.Send(keyPress(name))
				a.WaitFor("the screen to change after "+name, func(now string) bool { return now != screen })
			}
			screen := a.Text()

			a.Send(keyPress(key.Name))

			a.WaitFor("the screen to change after "+key.Name+" while "+key.State, func(now string) bool {
				if check, ok := after[key.Name]; ok {
					return check(now)
				}
				return now != screen
			})
		})
	}
}
