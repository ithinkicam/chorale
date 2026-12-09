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

func TestScrolledBackWhileAReplyArrives(t *testing.T) {
	script := `{"prompts": [{"steps": [{"reply": "` + replyOf(57) + `"}, {"pause": "1500ms"}, {"reply": "\nmore 1\nmore 2\nmore 3"}]}]}`
	a, svc, id := openSession(t, "", script)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitFor("the end of the first part", func(screen string) bool { return strings.Contains(screen, "row 57") })
	a.Send(tea.KeyPressMsg{Code: tea.KeyPgUp})
	a.WaitForText("↓ 9 lines below")
	before := a.Lines()[4:14]

	a.WaitFor("the reply to have finished", func(screen string) bool { return strings.Contains(screen, "↓ 12 lines below") })

	after := a.Lines()[4:14]
	if strings.Join(before, "\n") != strings.Join(after, "\n") {
		t.Errorf("the transcript moved:\nbefore:\n%s\nafter:\n%s", strings.Join(before, "\n"), strings.Join(after, "\n"))
	}
}

func TestPageDownBackToTheEnd(t *testing.T) {
	a, svc, id := openSession(t, "", toolScript(`{"reply": "`+replyOf(70)+`"}`))
	svc.Prompt(t, id, "go")
	a.WaitFor("the end of the reply", func(screen string) bool { return strings.Contains(screen, "row 70") })
	a.Send(tea.KeyPressMsg{Code: tea.KeyPgUp})
	a.WaitForText("↓ 9 lines below")

	a.Send(tea.KeyPressMsg{Code: tea.KeyPgDown})

	a.WaitFor("the end of the transcript", func(screen string) bool {
		return strings.Contains(screen, "row 70") && !strings.Contains(screen, "lines below")
	})
}
