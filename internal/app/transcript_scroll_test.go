package app_test

import (
	"strconv"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
)

// replyOf is a reply of n lines, "row 1" to "row n", written as JSON.
func replyOf(n int) string {
	var lines []string
	for i := 1; i <= n; i++ {
		lines = append(lines, "row "+strconv.Itoa(i))
	}
	return strings.Join(lines, `\n`)
}

func TestScrollingBack(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`{"reply": "`+replyOf(57)+`"}`))
	svc.Prompt(t, id, "go")
	a.WaitFor("the end of the reply", func(screen string) bool { return strings.Contains(screen, "row 57") })

	a.Send(tea.KeyPressMsg{Code: tea.KeyPgUp})

	a.WaitForText("↓ 9 lines below")
	wantNoLine(t, a, "row 57")
}

func TestShiftPageUpScrollsToo(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`{"reply": "`+replyOf(57)+`"}`))
	svc.Prompt(t, id, "go")
	a.WaitFor("the end of the reply", func(screen string) bool { return strings.Contains(screen, "row 57") })

	a.Send(tea.KeyPressMsg{Code: tea.KeyPgUp, Mod: tea.ModShift})

	a.WaitForText("↓ 9 lines below")
}
