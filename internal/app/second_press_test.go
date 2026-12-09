package app_test

import (
	"strings"
	"testing"
)

// planScript asks permission for "Approve Plan" with the adapter's plan options.
const planScript = `{"prompts": [{"steps": [{"permission": {"tool_call": "c1", "title": "Approve Plan", "kind": "switch_mode", "options": [
	{"id": "exit-plan-auto", "name": "Yes, and use auto mode", "kind": "allow_always"},
	{"id": "exit-plan-bypass", "name": "Yes, and bypass permissions", "kind": "allow_always"},
	{"id": "exit-plan-default", "name": "Yes, manually approve edits", "kind": "allow_once"},
	{"id": "plan-no", "name": "No, keep planning", "kind": "reject_once"}]}}]}]}`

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
