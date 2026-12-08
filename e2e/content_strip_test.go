package e2e

import (
	"testing"

	"github.com/ithinkicam/chorale/internal/service"
)

func TestEscapeSequencesInAReplyAreStripped(t *testing.T) {
	raw := "safe\x1b]52;c;ZXZpbA==\atext\x1b[31mred\u0085\rend\tok\nnext"
	_, c, id := readySession(t, `{"prompts": [{"steps": [{"reply": `+scriptString(t, raw)+`}]}]}`)

	mustPrompt(t, c, id, "go")

	reply := waitForKind(t, c, service.KindReply)
	if want := "safetextredend\tok\nnext"; reply.Text != want {
		t.Errorf("the reply is %q, want %q", reply.Text, want)
	}
}

func TestEscapeSequencesInAPermissionRequestAreStripped(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "call_1", "title": `+scriptString(t, "ls\x1b[2J")+`, "kind": "execute",
			"content": [{"type": "content", "content": {"type": "text", "text": `+scriptString(t, "out\x1b[0m")+`}}],
			"options": [
				{"id": "allow-once", "name": `+scriptString(t, "Yes\a")+`, "kind": "allow_once"},
				{"id": "reject", "name": "No", "kind": "reject_once"}
			]}}
	]}]}`)

	mustPrompt(t, c, id, "go")
	request := waitForKind(t, c, service.KindPermissionRequest)
	waiting := approvals(t, c)

	if request.Title != "ls" {
		t.Errorf("the request's title is %q, want ls", request.Title)
	}
	assertOneText(t, request, "out")
	if len(request.Options) != 2 || request.Options[0].Name != "Yes" || request.Options[1].Name != "No" {
		t.Errorf("the request's options are %+v, want Yes and No", request.Options)
	}
	if request.Options[0].ID != "allow-once" || request.Options[1].ID != "reject" {
		t.Errorf("the options' identifiers are %q and %q, want allow-once and reject", request.Options[0].ID, request.Options[1].ID)
	}
	if len(waiting) != 1 || waiting[0].Title != "ls" || waiting[0].Options[0].Name != "Yes" {
		t.Errorf("approvals.list holds %+v, want the same cleaned title and options", waiting)
	}
}

func TestEscapeSequencesInAToolCallAreStripped(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": `+scriptString(t, "Edit\x1b[2J notes")+`, "kind": "edit", "content": [
			{"type": "diff", "path": `+scriptString(t, "/p/\x1b]0;x\a")+`, "oldText": `+scriptString(t, "a\x1b[31m\r\n")+`, "newText": `+scriptString(t, "b\x1b[0m")+`},
			{"type": "content", "content": {"type": "text", "text": `+scriptString(t, "\x1b[2Jdone")+`}}
		]}}
	]}]}`)

	mustPrompt(t, c, id, "go")

	calls := toolCallsOfATurn(t, c)
	if len(calls) != 1 || len(calls[0].Content) != 2 {
		t.Fatalf("the turn's tool calls are %+v, want one with two items", calls)
	}
	if calls[0].Title != "Edit notes" {
		t.Errorf("the title is %q, want Edit notes", calls[0].Title)
	}
	d := calls[0].Content[0]
	if d.Path != "/p/" || d.OldText == nil || *d.OldText != "a\n" || d.NewText != "b" {
		t.Errorf("the diff is %+v, want the path /p/, old text a with a new line and new text b", d)
	}
	if calls[0].Content[1].Text != "done" {
		t.Errorf("the text is %q, want done", calls[0].Content[1].Text)
	}
}

func TestEscapeSequencesInAThoughtAndAPlanAreStripped(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"thought": `+scriptString(t, "think\x1b[2Jing")+`},
		{"plan": [{"content": `+scriptString(t, "Write\x1b[31m the test")+`, "priority": "high", "status": "pending"}]}
	]}]}`)

	mustPrompt(t, c, id, "go")

	events := eventsUntilReady(t, c)
	for _, e := range events {
		switch e.Kind {
		case service.KindThought:
			if e.Text != "thinking" {
				t.Errorf("the thought is %q, want thinking", e.Text)
			}
		case service.KindPlan:
			if len(e.Entries) != 1 || e.Entries[0].Text != "Write the test" {
				t.Errorf("the plan is %+v, want one entry, Write the test", e.Entries)
			}
		}
	}
}

func TestEscapeSequencesInAnErrorMessageAreStripped(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [{"error": {"message": `+scriptString(t, "Usage \x1b]52;c;eA==\alimit")+`}}]}]}`)

	mustPrompt(t, c, id, "go")

	events := eventsUntilReady(t, c)
	assertEvents(t, events[len(events)-2:], "turn_end error Usage limit", "state ready")
}
