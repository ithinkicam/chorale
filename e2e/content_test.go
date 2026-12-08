package e2e

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/content"
	"github.com/ithinkicam/chorale/internal/service"
)

func toolCallsOfATurn(t *testing.T, c *api.Client) []service.Event {
	t.Helper()
	var calls []service.Event
	for _, e := range eventsUntilReady(t, c) {
		if e.Kind == service.KindToolCall {
			calls = append(calls, e)
		}
	}
	return calls
}

func TestADiffATextAndAnImage(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Edit notes.txt", "kind": "edit", "content": [
			{"type": "diff", "path": "/p/notes.txt", "oldText": "a\n", "newText": "b\n"},
			{"type": "content", "content": {"type": "text", "text": "Done"}},
			{"type": "content", "content": {"type": "image", "data": "aGk=", "mimeType": "image/png"}}
		]}}
	]}]}`)

	mustPrompt(t, c, id, "go")

	calls := toolCallsOfATurn(t, c)
	if len(calls) != 1 {
		t.Fatalf("the turn has %d tool call events, want 1: %+v", len(calls), calls)
	}
	got := calls[0].Content
	if len(got) != 3 {
		t.Fatalf("the tool call's content is %+v, want a diff, a text and an image", got)
	}
	if d := got[0]; d.Type != content.TypeDiff || d.Path != "/p/notes.txt" || d.OldText == nil || *d.OldText != "a\n" || d.NewText != "b\n" {
		t.Errorf("the first item is %+v, want the diff of /p/notes.txt from a to b", d)
	}
	if x := got[1]; x.Type != content.TypeText || x.Text != "Done" {
		t.Errorf("the second item is %+v, want the text Done", x)
	}
	if o := got[2]; o.Type != content.TypeOther || o.ContentType != "image" {
		t.Errorf("the third item is %+v, want an other item of type image", o)
	}
}

func TestADiffWithoutOldText(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Write notes.txt", "kind": "edit", "content": [
			{"type": "diff", "path": "/p/notes.txt", "newText": "hello\n"}
		]}}
	]}]}`)

	mustPrompt(t, c, id, "go")

	calls := toolCallsOfATurn(t, c)
	if len(calls) != 1 || len(calls[0].Content) != 1 {
		t.Fatalf("the turn's tool calls are %+v, want one with one content item", calls)
	}
	d := calls[0].Content[0]
	if d.Type != content.TypeDiff || d.Path != "/p/notes.txt" || d.NewText != "hello\n" {
		t.Errorf("the item is %+v, want the diff of /p/notes.txt to hello", d)
	}
	if d.OldText != nil {
		t.Errorf("the diff's old text is %q, want none", *d.OldText)
	}
}

func assertOneText(t *testing.T, call service.Event, want string) {
	t.Helper()
	if len(call.Content) != 1 || call.Content[0].Type != content.TypeText || call.Content[0].Text != want {
		t.Errorf("the %s event's content is %+v, want the text %q", call.Status, call.Content, want)
	}
}

func TestContentIsSentWhenItChanges(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "go test ./...", "kind": "execute", "content": [
			{"type": "content", "content": {"type": "text", "text": "starting"}}
		]}},
		{"tool_update": {"id": "call_1", "status": "completed"}},
		{"tool_update": {"id": "call_1", "content": [
			{"type": "content", "content": {"type": "text", "text": "all passed"}}
		]}}
	]}]}`)

	mustPrompt(t, c, id, "go")

	calls := toolCallsOfATurn(t, c)
	if len(calls) != 3 {
		t.Fatalf("the turn has %d tool call events, want 3: %+v", len(calls), calls)
	}
	assertOneText(t, calls[0], "starting")
	if calls[1].Content != nil {
		t.Errorf("the status update's content is %+v, want none", calls[1].Content)
	}
	assertOneText(t, calls[2], "all passed")
}

func TestAToolCallReportedWithoutContent(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Read go.mod", "kind": "read"}}
	]}]}`)

	mustPrompt(t, c, id, "go")

	calls := toolCallsOfATurn(t, c)
	if len(calls) != 1 {
		t.Fatalf("the turn has %d tool call events, want 1: %+v", len(calls), calls)
	}
	if calls[0].Content == nil || len(calls[0].Content) != 0 {
		t.Errorf("the tool call's content is %#v, want an empty list", calls[0].Content)
	}
}

func TestAnUpdateThatEmptiesTheContent(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Write draft.txt", "kind": "edit", "content": [
			{"type": "content", "content": {"type": "text", "text": "draft"}}
		]}},
		{"tool_update": {"id": "call_1", "content": []}}
	]}]}`)

	mustPrompt(t, c, id, "go")

	calls := toolCallsOfATurn(t, c)
	if len(calls) != 2 {
		t.Fatalf("the turn has %d tool call events, want 2: %+v", len(calls), calls)
	}
	if calls[1].Content == nil || len(calls[1].Content) != 0 {
		t.Errorf("the second event's content is %#v, want an empty list", calls[1].Content)
	}
}

const planText = "1. Write the test\\n2. Make it pass"

func TestAPlanToApprove(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Approve Plan", "kind": "switch_mode", "content": [
			{"type": "content", "content": {"type": "text", "text": "`+planText+`"}}
		]}},
		{"permission": {"tool_call": "call_1", "title": "Approve Plan", "kind": "switch_mode",
			"content": [{"type": "content", "content": {"type": "text", "text": "`+planText+`"}}],
			"options": [
				{"id": "exit-plan-bypass", "name": "Yes, and bypass permissions", "kind": "allow_always"},
				{"id": "exit-plan-default", "name": "Yes, manually approve edits", "kind": "allow_once"},
				{"id": "exit-plan-keep", "name": "No, keep planning", "kind": "reject_once"}
			]}}
	]}]}`)

	mustPrompt(t, c, id, "go")

	request := waitForKind(t, c, service.KindPermissionRequest)
	if request.Title != "Approve Plan" {
		t.Errorf("the request's title is %q, want Approve Plan", request.Title)
	}
	assertOneText(t, request, "1. Write the test\n2. Make it pass")
	want := []service.Option{
		{ID: "exit-plan-bypass", Name: "Yes, and bypass permissions", Kind: "allow_always"},
		{ID: "exit-plan-default", Name: "Yes, manually approve edits", Kind: "allow_once"},
		{ID: "exit-plan-keep", Name: "No, keep planning", Kind: "reject_once"},
	}
	if !slices.Equal(request.Options, want) {
		t.Errorf("the request's options are %+v, want %+v", request.Options, want)
	}
}

func TestARequestWithoutContentOfItsOwn(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Edit notes.txt", "kind": "edit", "content": [
			{"type": "diff", "path": "/p/notes.txt", "oldText": "a\n", "newText": "b\n"}
		]}},
		{"permission": {"tool_call": "call_1", "title": "Edit notes.txt", "kind": "edit",
			"options": [{"id": "allow", "name": "Allow once", "kind": "allow_once"}]}}
	]}]}`)

	mustPrompt(t, c, id, "go")
	request := waitForKind(t, c, service.KindPermissionRequest)
	if err := answerRequest(t, c, request.Request, "allow"); err != nil {
		t.Fatalf("approvals.answer returned %v, want {}", err)
	}
	rest := eventsUntilReady(t, c)

	if len(request.Content) != 1 {
		t.Fatalf("the request's content is %+v, want the diff", request.Content)
	}
	if d := request.Content[0]; d.Type != content.TypeDiff || d.Path != "/p/notes.txt" || d.OldText == nil || *d.OldText != "a\n" || d.NewText != "b\n" {
		t.Errorf("the request's content is %+v, want the diff of /p/notes.txt from a to b", d)
	}
	for _, e := range rest {
		if e.Kind == service.KindToolCall {
			t.Errorf("a tool call event %+v arrived after the request, want none", e)
		}
	}
}

func scriptString(t *testing.T, s string) string {
	t.Helper()
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatalf("encoding the script's text: %v", err)
	}
	return string(data)
}

func TestALongOutputIsCutInTheMiddle(t *testing.T) {
	var out strings.Builder
	for i := 1; i <= 20000; i++ {
		if i > 1 {
			out.WriteByte('\n')
		}
		fmt.Fprintf(&out, "line %d", i)
	}
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "go test ./...", "kind": "execute", "content": [
			{"type": "content", "content": {"type": "text", "text": `+scriptString(t, out.String())+`}}
		]}}
	]}]}`)

	mustPrompt(t, c, id, "go")

	calls := toolCallsOfATurn(t, c)
	if len(calls) != 1 || len(calls[0].Content) != 1 {
		t.Fatalf("the turn's tool calls are %d events, want one with one text", len(calls))
	}
	item := calls[0].Content[0]
	if item.Type != content.TypeText || !item.Cut {
		t.Errorf("the item is type %q, cut %v, want a text that was cut", item.Type, item.Cut)
	}
	if size := len(scriptString(t, item.Text)); size > 65536 {
		t.Errorf("the text encodes to %d bytes, want at most 65,536", size)
	}
	if !strings.HasPrefix(item.Text, "line 1\n") || !strings.HasSuffix(item.Text, "line 20000") {
		t.Errorf("the text starts %.12q and ends %q, want line 1 first and line 20000 last", item.Text, item.Text[max(0, len(item.Text)-12):])
	}
	markers := 0
	for _, line := range strings.Split(item.Text, "\n") {
		if strings.HasPrefix(line, "[Chorale left out ") && strings.HasSuffix(line, " bytes here.]") {
			markers++
		}
	}
	if markers != 1 {
		t.Errorf("the text has %d marker lines, want 1", markers)
	}
}

func TestEscapedCharactersCountAtTheirEncodedSize(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Odd output", "kind": "execute", "content": [
			{"type": "content", "content": {"type": "text", "text": `+scriptString(t, strings.Repeat("<", 200000))+`}},
			{"type": "content", "content": {"type": "text", "text": `+scriptString(t, strings.Repeat(" ", 200000))+`}}
		]}}
	]}]}`)

	mustPrompt(t, c, id, "go")

	calls := toolCallsOfATurn(t, c)
	if len(calls) != 1 || len(calls[0].Content) != 2 {
		t.Fatalf("the turn's tool calls are %+v, want one with two texts", calls)
	}
	for i, item := range calls[0].Content {
		if !item.Cut {
			t.Errorf("text %d was not cut", i+1)
		}
		if size := len(scriptString(t, item.Text)); size > 65536 {
			t.Errorf("text %d encodes to %d bytes, want at most 65,536", i+1, size)
		}
	}
}

func TestTooManyItems(t *testing.T) {
	var items []string
	for i := 1; i <= 20; i++ {
		items = append(items, fmt.Sprintf(`{"type": "content", "content": {"type": "text", "text": "item %d"}}`, i))
	}
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": "Write notes.txt", "kind": "edit", "content": [`+strings.Join(items, ",")+`]}}
	]}]}`)

	mustPrompt(t, c, id, "go")

	calls := toolCallsOfATurn(t, c)
	if len(calls) != 1 {
		t.Fatalf("the turn has %d tool call events, want 1", len(calls))
	}
	if got := calls[0].Content; len(got) != 16 {
		t.Fatalf("the event holds %d items, want 16", len(got))
	} else {
		for i, item := range got {
			if want := fmt.Sprintf("item %d", i+1); item.Text != want {
				t.Errorf("item %d is %q, want %q", i+1, item.Text, want)
			}
		}
	}
	if left := calls[0].ContentLeftOut; left != 4 {
		t.Errorf("contentLeftOut is %d, want 4", left)
	}
}

func TestALongTitleIsCut(t *testing.T) {
	title := strings.Repeat("&", 100000)
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "call_1", "title": `+scriptString(t, title)+`, "kind": "execute",
			"options": [{"id": "allow", "name": "Allow once", "kind": "allow_once"}]}}
	]}]}`)

	mustPrompt(t, c, id, "go")
	request := waitForKind(t, c, service.KindPermissionRequest)
	waiting := approvals(t, c)

	if !request.TitleCut {
		t.Error("the request's titleCut is false, want true")
	}
	if size := len(scriptString(t, request.Title)); size > 65536 {
		t.Errorf("the request's title encodes to %d bytes, want at most 65,536", size)
	}
	if len(waiting) != 1 || waiting[0].Title != request.Title {
		t.Errorf("approvals.list holds %d requests, the first titled %.20q, want the request's own title", len(waiting), firstTitle(waiting))
	}
}

func firstTitle(a []service.Approval) string {
	if len(a) == 0 {
		return ""
	}
	return a[0].Title
}

func TestALongToolCallTitleIsCutToo(t *testing.T) {
	_, c, id := readySession(t, `{"prompts": [{"steps": [
		{"tool_call": {"id": "call_1", "title": `+scriptString(t, strings.Repeat("&", 100000))+`, "kind": "execute"}}
	]}]}`)

	mustPrompt(t, c, id, "go")

	calls := toolCallsOfATurn(t, c)
	if len(calls) != 1 || !calls[0].TitleCut || len(scriptString(t, calls[0].Title)) > 65536 {
		t.Errorf("the tool call events are %d, the first with titleCut %v and a title of %d bytes, want one cut to at most 65,536", len(calls), calls[0].TitleCut, len(calls[0].Title))
	}
}
