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
