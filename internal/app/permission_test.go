package app_test

import (
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/termtest"
)

// askScript is a fake agent that asks permission for "rm notes.txt", with the options "Yes" and
// "No", and then says "Asked." once it has an answer.
const askScript = `{"prompts": [{"steps": [
	{"permission": {"tool_call": "c1", "title": "rm notes.txt", "kind": "execute", "options": [
		{"id": "yes", "name": "Yes", "kind": "allow_once"},
		{"id": "no", "name": "No", "kind": "reject_once"}]}},
	{"reply": "Asked."}]}]}`

// askingSession opens a session at 60 by 20 with an empty prompt and the agent of script waiting
// for a permission answer, once the request is on screen.
func askingSession(t *testing.T, script string) (*termtest.App, *termtest.Service, string) {
	t.Helper()
	a, svc, id := openSession(t, "", script)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("⚑ Claude asks permission")
	return a, svc, id
}

func TestPermissionPromptAt60Columns(t *testing.T) {
	a, _, _ := askingSession(t, askScript)

	wantLines(t, a, "⚑ Claude asks permission", "rm notes.txt", "1  Yes (allow once)", "2  No (deny once)")
	if !strings.Contains(a.Lines()[2], "⚑ needs you") {
		t.Errorf("the header's third line reads %q, want \"⚑ needs you\"", a.Lines()[2])
	}
}

const twoRequestsScript = `{"prompts": [{"steps": [
	{"permission": {"tool_call": "c1", "title": "rm a.txt", "no_wait": true, "options": [
		{"id": "yes", "name": "Yes", "kind": "allow_once"},
		{"id": "no", "name": "No", "kind": "reject_once"}]}},
	{"pause": "300ms"},
	{"permission": {"tool_call": "c2", "title": "rm b.txt", "options": [
		{"id": "yes", "name": "Yes", "kind": "allow_once"},
		{"id": "no", "name": "No", "kind": "reject_once"}]}}]}]}`

func TestTwoRequestsAtOnce(t *testing.T) {
	a, svc, id := openSession(t, "", twoRequestsScript)
	svc.PromptWithoutWaiting(t, id, "go")

	a.WaitForText("⚑ Claude asks permission · 1 of 2")

	wantLines(t, a, "rm a.txt")
	wantNoLine(t, a, "rm b.txt")
}
