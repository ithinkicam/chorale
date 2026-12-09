package transcript_test

import (
	"reflect"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/content"
	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/transcript"
)

func apply(t *transcript.Transcript, events ...service.Event) {
	for _, e := range events {
		t.Apply(e)
	}
}

func reply(text string) service.Event  { return service.Event{Kind: service.KindReply, Text: text} }
func prompt(text string) service.Event { return service.Event{Kind: service.KindPrompt, Text: text} }

func tool(id, status string, items []content.Item) service.Event {
	return service.Event{Kind: service.KindToolCall, ToolCall: id, Title: "pytest", ToolKind: "execute", Status: status, Content: items}
}

func texts(t *transcript.Transcript) []string {
	var out []string
	for _, e := range t.Entries() {
		out = append(out, e.Text())
	}
	return out
}

func TestReplyChunksJoinIntoOneReply(t *testing.T) {
	tr := transcript.New()
	apply(tr, prompt("list"), reply("There are "), reply("two files."))
	if got, want := texts(tr), []string{"list", "There are two files."}; !reflect.DeepEqual(got, want) {
		t.Errorf("the entries are %q, want %q", got, want)
	}
}

func TestAReplyAfterAToolCallIsAnotherReply(t *testing.T) {
	tr := transcript.New()
	apply(tr, reply("one"), tool("a", "completed", nil), tool("b", "completed", nil), reply("two"))
	if n := len(tr.Entries()); n != 4 {
		t.Errorf("there are %d entries, want 4", n)
	}
}

func TestAnEscapeSequenceSplitAcrossChunksIsRemoved(t *testing.T) {
	tr := transcript.New()
	apply(tr, reply("safe\x1b]52;c;ZXZ"), reply("pbA==\x07text"))
	if got := texts(tr); !reflect.DeepEqual(got, []string{"safetext"}) {
		t.Errorf("the entries are %q, want safetext", got)
	}
}

func TestThoughtsAreDropped(t *testing.T) {
	tr := transcript.New()
	apply(tr, service.Event{Kind: service.KindThought, Text: "maybe ls"}, reply("Done."))
	if got := texts(tr); !reflect.DeepEqual(got, []string{"Done."}) {
		t.Errorf("the entries are %q, want only the reply", got)
	}
}

func TestAToolCallIsUpdatedInPlace(t *testing.T) {
	tr := transcript.New()
	apply(tr, tool("a", "in_progress", nil), reply("x"), tool("a", "completed", nil))
	entries := tr.Entries()
	if len(entries) != 2 || entries[0].Tool.Status != "completed" {
		t.Errorf("the entries are %d, the first tool call's status %q, want 2 and completed", len(entries), entries[0].Tool.Status)
	}
}

func TestAnUpdateWithoutContentKeepsTheContent(t *testing.T) {
	tr := transcript.New()
	items := []content.Item{{Type: content.TypeText, Text: "output"}}
	apply(tr, tool("a", "in_progress", items), tool("a", "completed", nil))
	if got := tr.Entries()[0].Tool.Content; len(got) != 1 || got[0].Text != "output" {
		t.Errorf("the content is %v, want the output kept", got)
	}
}

func TestAnUpdateWithContentReplacesIt(t *testing.T) {
	tr := transcript.New()
	apply(tr,
		tool("a", "in_progress", []content.Item{{Type: content.TypeText, Text: "old"}}),
		tool("a", "completed", []content.Item{{Type: content.TypeText, Text: "new"}}))
	if got := tr.Entries()[0].Tool.Content; len(got) != 1 || got[0].Text != "new" {
		t.Errorf("the content is %v, want it replaced by new", got)
	}
}

func TestAnUpdateWithEmptyContentEmptiesIt(t *testing.T) {
	tr := transcript.New()
	apply(tr,
		tool("a", "in_progress", []content.Item{{Type: content.TypeText, Text: "old"}}),
		tool("a", "completed", []content.Item{}))
	if got := tr.Entries()[0].Tool.Content; len(got) != 0 {
		t.Errorf("the content is %v, want it empty", got)
	}
}

func TestToolCallContentIsCleaned(t *testing.T) {
	tr := transcript.New()
	old := "a\x1b[31m"
	apply(tr, tool("a", "completed", []content.Item{{Type: content.TypeDiff, Path: "f\x1b[0m", OldText: &old, NewText: "b\u202e"}}))
	item := tr.Entries()[0].Tool.Content[0]
	if item.Path != "f" || *item.OldText != "a" || item.NewText != "b" {
		t.Errorf("the diff item is %q, %q, %q, want f, a, b", item.Path, *item.OldText, item.NewText)
	}
}

func TestAPlanIsReplacedInPlace(t *testing.T) {
	tr := transcript.New()
	first := service.Event{Kind: service.KindPlan, Entries: []service.PlanEntry{{Text: "write", Status: "in_progress"}, {Text: "run", Status: "pending"}}}
	second := service.Event{Kind: service.KindPlan, Entries: []service.PlanEntry{{Text: "write", Status: "completed"}, {Text: "run", Status: "in_progress"}}}
	apply(tr, first, reply("x"), second)
	entries := tr.Entries()
	if len(entries) != 2 || entries[0].Kind != transcript.PlanEntry || entries[0].Plan[0].Status != "completed" {
		t.Errorf("the entries are %d, the plan %v, want 2 and the second plan first", len(entries), entries[0].Plan)
	}
}

func TestANewTurnStartsANewPlan(t *testing.T) {
	tr := transcript.New()
	plan := service.Event{Kind: service.KindPlan, Entries: []service.PlanEntry{{Text: "write", Status: "pending"}}}
	apply(tr, prompt("one"), plan, prompt("two"), plan)
	var plans int
	for _, e := range tr.Entries() {
		if e.Kind == transcript.PlanEntry {
			plans++
		}
	}
	if plans != 2 {
		t.Errorf("there are %d plans, want one for each turn", plans)
	}
}

func TestTurnEndNotes(t *testing.T) {
	cases := []struct {
		event service.Event
		want  []string
	}{
		{service.Event{Kind: service.KindTurnEnd, Reason: "finished"}, nil},
		{service.Event{Kind: service.KindTurnEnd, Reason: "cancelled"}, []string{"Turn ended: cancelled."}},
		{service.Event{Kind: service.KindTurnEnd, Reason: "error", Message: "Usage limit reached"}, []string{"Turn ended: error. Usage limit reached"}},
	}
	for _, c := range cases {
		tr := transcript.New()
		apply(tr, c.event)
		if got := texts(tr); !reflect.DeepEqual(got, c.want) {
			t.Errorf("a turn ending for %q gives the entries %q, want %q", c.event.Reason, got, c.want)
		}
	}
}

func TestAFailedOrStoppedSessionEndsWithANote(t *testing.T) {
	tr := transcript.New()
	apply(tr,
		service.Event{Kind: service.KindState, State: service.StateFailed, Message: "Claude Code stopped unexpectedly with exit code 3."})
	tr2 := transcript.New()
	apply(tr2, service.Event{Kind: service.KindState, State: service.StateStopped})
	if got, want := texts(tr), []string{"✗ The session failed. Claude Code stopped unexpectedly with exit code 3."}; !reflect.DeepEqual(got, want) {
		t.Errorf("a failed session's entries are %q, want %q", got, want)
	}
	if got, want := texts(tr2), []string{"■ The session stopped."}; !reflect.DeepEqual(got, want) {
		t.Errorf("a stopped session's entries are %q, want %q", got, want)
	}
	if tr.State() != service.StateFailed {
		t.Errorf("the state is %q, want failed", tr.State())
	}
}

func TestAStateThatIsNotTheEndAddsNoNote(t *testing.T) {
	tr := transcript.New()
	apply(tr, service.Event{Kind: service.KindState, State: service.StateWorking})
	if len(tr.Entries()) != 0 || tr.State() != service.StateWorking {
		t.Errorf("there are %d entries and the state is %q, want none and working", len(tr.Entries()), tr.State())
	}
}

func request(id, title string) service.Event {
	return service.Event{Kind: service.KindPermissionRequest, Request: id, ToolCall: "t", Title: title,
		Options: []service.Option{{ID: "allow", Name: "Yes\x1b[31m", Kind: "allow_once"}}}
}

func TestRequestsWaitOldestFirstAndLeaveWhenSettled(t *testing.T) {
	for _, kind := range []string{service.KindPermissionAnswered, service.KindPermissionCancelled, service.KindPermissionWithdrawn} {
		tr := transcript.New()
		apply(tr, request("r1", "one"), request("r2", "two"))
		if got := tr.Requests(); len(got) != 2 || got[0].ID != "r1" || got[1].ID != "r2" {
			t.Fatalf("the requests are %v, want r1 then r2", got)
		}
		apply(tr, service.Event{Kind: kind, Request: "r1"})
		if got := tr.Requests(); len(got) != 1 || got[0].ID != "r2" {
			t.Errorf("after a %s event the requests are %v, want only r2", kind, got)
		}
	}
}

func TestARequestsTextIsCleaned(t *testing.T) {
	tr := transcript.New()
	apply(tr, request("r1", "rm\u202e x"))
	got := tr.Requests()[0]
	if got.Title != "rm x" || got.Options[0].Name != "Yes" || got.Options[0].ID != "allow" {
		t.Errorf("the request's title is %q and its option %q (%q), want %q and Yes (allow)", got.Title, got.Options[0].Name, got.Options[0].ID, "rm x")
	}
}

func TestAQueuedPromptStaysLastAndIsReplacedByTheServicesPrompt(t *testing.T) {
	tr := transcript.New()
	apply(tr, prompt("first"), reply("working"))
	if !tr.QueuePrompt("second") {
		t.Fatal("the prompt wasn't queued")
	}
	apply(tr, reply(" on it"), tool("a", "in_progress", nil))
	var kinds []string
	for _, e := range tr.Entries() {
		kinds = append(kinds, e.Text())
	}
	if got := strings.Join(kinds, "|"); got != "first|working on it||second" {
		t.Errorf("the entries are %q, want the queued prompt last", got)
	}
	apply(tr, prompt("second"))
	entries := tr.Entries()
	last := entries[len(entries)-1]
	if last.Text() != "second" || last.Prompt != transcript.Sent || tr.Pending() != nil || len(entries) != 4 {
		t.Errorf("after the service's prompt, the last entry is %q with status %v and %d entries, want second, sent, 4", last.Text(), last.Prompt, len(entries))
	}
}

func TestOnlyOnePromptCanBeQueued(t *testing.T) {
	tr := transcript.New()
	tr.QueuePrompt("first")
	if tr.QueuePrompt("second") {
		t.Error("a second prompt was queued, want it refused")
	}
}

func TestTakingBackAQueuedPromptRemovesIt(t *testing.T) {
	tr := transcript.New()
	tr.QueuePrompt("first")
	tr.MarkNotKnown()
	if tr.Pending().Prompt != transcript.NotKnown {
		t.Errorf("the pending prompt's status is %v, want not known", tr.Pending().Prompt)
	}
	text, ok := tr.TakeBack()
	if !ok || text != "first" || len(tr.Entries()) != 0 {
		t.Errorf("taking back gave %q, %v with %d entries left, want first, true and none", text, ok, len(tr.Entries()))
	}
	if _, ok := tr.TakeBack(); ok {
		t.Error("a second take back found a prompt, want none")
	}
}

func TestAnotherPromptDoesNotReplaceAQueuedOne(t *testing.T) {
	tr := transcript.New()
	tr.QueuePrompt("mine")
	apply(tr, prompt("theirs"))
	entries := tr.Entries()
	if len(entries) != 2 || entries[0].Text() != "theirs" || entries[1].Prompt != transcript.Queued {
		t.Errorf("the entries are %q, want theirs then my queued prompt", texts(tr))
	}
}

func TestRowsAreBuiltOnlyWhenAnEntryOrItsWidthChanges(t *testing.T) {
	tr := transcript.New()
	apply(tr, tool("a", "in_progress", nil), reply("one"))
	build := func() []string { return []string{"row"} }
	for range 3 {
		for _, e := range tr.Entries() {
			e.Rows(60, 0, build)
		}
	}
	if tr.Wraps() != 2 {
		t.Fatalf("after three draws of two entries the rows were built %d times, want 2", tr.Wraps())
	}
	apply(tr, reply(" two"))
	for _, e := range tr.Entries() {
		e.Rows(60, 0, build)
	}
	if tr.Wraps() != 3 {
		t.Errorf("after one entry changed the rows were built %d times, want 3", tr.Wraps())
	}
	for _, e := range tr.Entries() {
		e.Rows(40, 0, build)
	}
	if tr.Wraps() != 5 {
		t.Errorf("after a new width the rows were built %d times, want 5", tr.Wraps())
	}
}
