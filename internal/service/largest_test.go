package service

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/content"
)

func TestTheLargestEventFits(t *testing.T) {
	worst := strings.Repeat("< ", (1<<20)/4)
	if len(worst) != 1<<20 {
		t.Fatalf("the worst-case string is %d bytes, want 1 MiB", len(worst))
	}
	items := make([]content.Item, 20)
	for i := range items {
		old := worst
		items[i] = content.Diff(worst, &old, worst)
	}
	h := newHarness(t)
	h.working()

	h.s.ReportToolCall(Event{Kind: KindToolCall, ToolCall: worst, Title: worst, ToolKind: "edit", Status: "pending"}, items, true)

	var event Event
	for _, e := range h.sink.all() {
		if e.Kind == KindToolCall {
			event = e
		}
	}
	data, err := json.Marshal(event)
	if err != nil {
		t.Fatalf("encoding the event: %v", err)
	}
	if len(data) > 4<<20 {
		t.Errorf("the encoded event is %d bytes, want at most %d", len(data), 4<<20)
	}
	if len(event.Content) != 16 || event.ContentLeftOut != 4 {
		t.Errorf("the event holds %d items and left out %d, want 16 and 4", len(event.Content), event.ContentLeftOut)
	}
	for i, item := range event.Content {
		if !item.Cut {
			t.Errorf("item %d was not cut", i+1)
		}
	}
}
