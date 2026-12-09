package transcript

import (
	"github.com/charmbracelet/x/ansi"

	"github.com/ithinkicam/chorale/internal/service"
)

// Entry is one thing in the transcript. Kind says which of its fields apply.
type Entry struct {
	Kind   EntryKind
	Prompt PromptStatus
	Tool   ToolCall
	Plan   []service.PlanEntry

	raw   string
	owner *Transcript

	revision int
	cache    rowCache
}

type rowCache struct {
	width    int
	method   ansi.Method
	revision int
	rows     []string
	valid    bool
}

// Text returns the text of a prompt, reply or note, cleaned for drawing.
func (e *Entry) Text() string { return Clean(e.raw) }

func (e *Entry) changed() { e.revision++ }

// Rows returns the rows build makes for this entry at a width. It calls build
// only when the entry or the width has changed since the last call.
func (e *Entry) Rows(width int, method ansi.Method, build func() []string) []string {
	c := &e.cache
	if c.valid && c.width == width && c.method == method && c.revision == e.revision {
		return c.rows
	}
	if e.owner != nil {
		e.owner.wraps++
	}
	*c = rowCache{width: width, method: method, revision: e.revision, rows: build(), valid: true}
	return c.rows
}
