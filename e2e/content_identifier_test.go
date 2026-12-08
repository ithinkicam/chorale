package e2e

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/service"
)

func TestALongToolCallIdentifier(t *testing.T) {
	long := strings.Repeat("a", 1000)
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "`+long+`", "title": "go test ./...", "kind": "execute"}},
		{"permission": {"tool_call": "`+long+`", "title": "go test ./...", "kind": "execute",
			"options": [{"id": "allow", "name": "Allow once", "kind": "allow_once"}]}},
		{"tool_update": {"id": "`+long+`", "status": "completed"}}
	]}]}`)

	mustPrompt(t, c, id, "go")
	var events []service.Event
	var request service.Event
	for {
		e := nextEvent(t, c)
		events = append(events, e)
		if e.Kind == service.KindPermissionRequest {
			request = e
			if err := answerRequest(t, c, e.Request, "allow"); err != nil {
				t.Fatalf("approvals.answer returned %v, want {}", err)
			}
		}
		if e.Kind == service.KindState && e.State == service.StateReady {
			break
		}
	}

	sum := sha256.Sum256([]byte(long))
	want := "chorale-" + hex.EncodeToString(sum[:])[:32]
	if request.ToolCall != want {
		t.Errorf("the request names the tool call %.40q, want %s", request.ToolCall, want)
	}
	var named int
	for _, e := range events {
		if e.Kind == service.KindToolCall {
			named++
			if e.ToolCall != want {
				t.Errorf("a tool call event names %.40q, want %s", e.ToolCall, want)
			}
		}
	}
	if named != 2 {
		t.Errorf("%d tool call events arrived, want 2", named)
	}
}

func TestAPermissionRequestHoldsAtMostSixteenItems(t *testing.T) {
	var items []string
	for i := 1; i <= 20; i++ {
		items = append(items, fmt.Sprintf(`{"type": "content", "content": {"type": "text", "text": "item %d"}}`, i))
	}
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "call_1", "title": "Write notes.txt", "kind": "edit", "content": [`+strings.Join(items, ",")+`],
			"options": [{"id": "allow", "name": "Allow once", "kind": "allow_once"}]}}
	]}]}`)

	mustPrompt(t, c, id, "go")
	request := waitForKind(t, c, service.KindPermissionRequest)

	if len(request.Content) != 16 || request.Content[15].Text != "item 16" {
		t.Errorf("the request holds %d items, want the first 16", len(request.Content))
	}
	if request.ContentLeftOut != 4 {
		t.Errorf("contentLeftOut is %d, want 4", request.ContentLeftOut)
	}
}
