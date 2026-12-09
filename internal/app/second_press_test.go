package app_test

import (
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"

	"github.com/ithinkicam/chorale/internal/termtest"
)

// planScript asks permission for "Approve Plan" with the adapter's plan options.
const planScript = `{"prompts": [{"steps": [{"permission": {"tool_call": "c1", "title": "Approve Plan", "kind": "switch_mode", "options": [
	{"id": "exit-plan-auto", "name": "Yes, and use auto mode", "kind": "allow_always"},
	{"id": "exit-plan-bypass", "name": "Yes, and bypass permissions", "kind": "allow_always"},
	{"id": "exit-plan-default", "name": "Yes, manually approve edits", "kind": "allow_once"},
	{"id": "plan-no", "name": "No, keep planning", "kind": "reject_once"}]}}]}]}`

// waitForStatus waits for the status rows, joined with single spaces, to hold want.
func waitForStatus(a *termtest.App, want string) {
	a.WaitFor("the status rows to read "+want, func(string) bool { return strings.Contains(statusRows(a), want) })
}

func TestBypassingPermissionsNeedsASecondPress(t *testing.T) {
	a, svc, _ := askingSession(t, planScript)
	a.WaitForText("▶ 1  Yes, and use auto mode")

	a.Type("2")

	a.WaitForText("Press 2 again to bypass permissions for this session.")
	wantNoAnswer(t, svc)
	a.Type("2")
	if option := waitForAnswer(t, svc); option != "exit-plan-bypass" {
		t.Errorf("the fake agent was answered %q, want \"exit-plan-bypass\"", option)
	}
}

func TestAnotherKeyCancelsTheSecondPress(t *testing.T) {
	a, svc, _ := askingSession(t, planScript)
	a.WaitForText("▶ 1  Yes, and use auto mode")
	a.Type("2")
	a.WaitForText("Press 2 again to bypass permissions for this session.")

	a.Type("4")

	a.WaitFor("the message to go", func(screen string) bool { return !strings.Contains(screen, "Press 2 again") })
	a.Type("2")
	a.WaitForText("Press 2 again to bypass permissions for this session.")
	wantNoAnswer(t, svc)
	wantLines(t, a, "⚑ Claude asks permission")
}

func TestApprovingEditsByHandNeedsASecondPress(t *testing.T) {
	a, svc, _ := askingSession(t, planScript)
	a.WaitForText("▶ 1  Yes, and use auto mode")

	a.Send(tea.KeyPressMsg{Code: tea.KeyDown})
	a.Send(tea.KeyPressMsg{Code: tea.KeyDown})
	a.WaitForText("▶ 3  Yes, manually approve edits")
	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	waitForStatus(a, "Press Enter again to leave auto mode and approve each edit yourself.")
	wantNoAnswer(t, svc)
	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})
	if option := waitForAnswer(t, svc); option != "exit-plan-default" {
		t.Errorf("the fake agent was answered %q, want \"exit-plan-default\"", option)
	}
}

func TestWhatEachPlanOptionSaysOnTheFirstPress(t *testing.T) {
	a, _, _ := askingSession(t, `{"prompts": [{"steps": [{"permission": {"tool_call": "c1", "title": "Approve Plan", "options": [
		{"id": "exit-plan-auto", "name": "a", "kind": "allow_always"},
		{"id": "exit-plan-accept-edits", "name": "b", "kind": "allow_always"},
		{"id": "exit-plan-clear-auto", "name": "c", "kind": "allow_always"},
		{"id": "exit-plan-clear-bypass", "name": "d", "kind": "allow_always"},
		{"id": "exit-plan-clear-accept-edits", "name": "e", "kind": "allow_always"},
		{"id": "exit-plan-clear-default", "name": "f", "kind": "allow_once"},
		{"id": "exit-plan-later", "name": "g", "kind": "allow_once"}]}}]}]}`)
	a.WaitForText("▶ 1  a")
	for i, words := range []string{
		"use auto mode for this session.",
		"accept edits without asking for this session.",
		"clear the context, then use auto mode for this session.",
		"clear the context, then bypass permissions for this session.",
		"clear the context, then accept edits without asking for this session.",
		"clear the context, then leave auto mode and approve each edit yourself.",
		"change how this session asks permission.",
	} {
		n := string(rune('1' + i))

		a.Type(n)

		waitForStatus(a, "Press "+n+" again to "+words)
		a.Send(tea.KeyPressMsg{Code: tea.KeyEscape})
		a.WaitFor("the message to go", func(screen string) bool { return !strings.Contains(screen, "Press "+n+" again") })
	}
}

func TestAnAllowAlwaysOptionNeedsASecondPress(t *testing.T) {
	a, svc, _ := askingSession(t, `{"prompts": [{"steps": [{"permission": {"tool_call": "c1", "title": "git status", "kind": "execute", "options": [
		{"id": "allow", "name": "Yes", "kind": "allow_once"},
		{"id": "allow-with-updates", "name": "Yes, and don't ask again for git status commands", "kind": "allow_always"},
		{"id": "reject", "name": "No", "kind": "reject_once"}]}}]}]}`)
	a.WaitForText("▶ 1  Yes (allow once)")

	a.Type("2")

	waitForStatus(a, "Press 2 again to stop being asked: Yes, and don't ask again for git status commands")
	if got := statusRows(a); got != "Press 2 again to stop being asked: Yes, and don't ask again for git status commands" {
		t.Errorf("the status rows read %q, want only the press message", got)
	}
	wantNoAnswer(t, svc)
	a.Type("2")
	if option := waitForAnswer(t, svc); option != "allow-with-updates" {
		t.Errorf("the fake agent was answered %q, want \"allow-with-updates\"", option)
	}
}

func TestTheStatusTakesThreeRowsWhileARequestWaits(t *testing.T) {
	long := strings.TrimSpace(strings.Repeat("never ask about this again ", 12))
	a, _, _ := askingSession(t, `{"prompts": [{"steps": [{"permission": {"tool_call": "c1", "title": "git status", "options": [
		{"id": "allow", "name": "Yes", "kind": "allow_once"},
		{"id": "always", "name": "`+long+`", "kind": "allow_always"}]}}]}]}`)
	a.WaitForText("▶ 1  Yes (allow once)")

	a.Type("2")

	waitForStatus(a, "Press 2 again to stop being asked: never ask")
	status := statusRows(a)
	if !strings.HasSuffix(status, "…") {
		t.Errorf("the status rows end %q, want them cut with \"…\"", status[max(len(status)-20, 0):])
	}
	rows := 0
	inBox := false
	for _, line := range a.Lines() {
		text := strings.TrimSpace(line)
		switch {
		case strings.HasSuffix(text, "Prompt"):
			inBox = true
		case strings.HasPrefix(text, "Enter send"):
			inBox = false
		case inBox && text != "":
			rows++
		}
	}
	if rows != 3 {
		t.Errorf("the status takes %d rows, want 3", rows)
	}
}
