package transcript

import (
	"slices"

	"github.com/ithinkicam/chorale/internal/content"
	"github.com/ithinkicam/chorale/internal/service"
)

// EntryKind says what an entry of the transcript is.
type EntryKind int

// The kinds of entry.
const (
	PromptEntry EntryKind = iota
	ReplyEntry
	ToolCallEntry
	PlanEntry
	NoteEntry
)

// PromptStatus says whether the service has a prompt.
type PromptStatus int

// The states of a prompt.
const (
	Sent PromptStatus = iota
	Queued
	NotKnown
)

// ToolCall is a tool call as last reported.
type ToolCall struct {
	ID             string
	Title          string
	TitleCut       bool
	Kind           string
	Status         string
	Content        []content.Item
	ContentLeftOut int
}

// Request is a permission request that is waiting.
type Request struct {
	ID             string
	ToolCall       string
	Title          string
	TitleCut       bool
	Content        []content.Item
	ContentLeftOut int
	Options        []service.Option
}

// Transcript is what a session has shown so far, built from its events.
type Transcript struct {
	entries  []*Entry
	requests []Request
	state    service.State
	tools    map[string]*Entry
	reply    *Entry
	plan     *Entry
	wraps    int
	layouts  int
}

// New returns an empty transcript.
func New() *Transcript {
	return &Transcript{tools: map[string]*Entry{}}
}

// Entries returns the entries in order. A prompt that isn't sent is always the last.
func (t *Transcript) Entries() []*Entry { return t.entries }

// Requests returns the waiting permission requests, oldest first.
func (t *Transcript) Requests() []Request { return t.requests }

// State returns the session's state as its last state event gave it.
func (t *Transcript) State() service.State { return t.state }

// Wraps returns how many times an entry's rows have been built.
func (t *Transcript) Wraps() int { return t.wraps }

// Layouts returns how many times the entries have been laid out for a draw.
func (t *Transcript) Layouts() int { return t.layouts }

// NoteLayout counts one layout of the entries for a draw.
func (t *Transcript) NoteLayout() { t.layouts++ }

// Apply updates the transcript with one event, in order.
func (t *Transcript) Apply(e service.Event) {
	switch e.Kind {
	case service.KindState:
		t.applyState(e)
	case service.KindPrompt:
		t.applyPrompt(e)
	case service.KindReply:
		t.applyReply(e)
	case service.KindToolCall:
		t.applyToolCall(e)
	case service.KindPlan:
		t.applyPlan(e)
	case service.KindPermissionRequest:
		t.requests = append(t.requests, Request{
			ID:             e.Request,
			ToolCall:       e.ToolCall,
			Title:          Clean(e.Title),
			TitleCut:       e.TitleCut,
			Content:        cleanItems(e.Content),
			ContentLeftOut: e.ContentLeftOut,
			Options:        cleanOptions(e.Options),
		})
	case service.KindPermissionAnswered, service.KindPermissionCancelled, service.KindPermissionWithdrawn:
		t.requests = slices.DeleteFunc(t.requests, func(r Request) bool { return r.ID == e.Request })
	case service.KindTurnEnd:
		t.applyTurnEnd(e)
	}
}

func (t *Transcript) applyState(e service.Event) {
	t.state = e.State
	var words string
	switch e.State {
	case service.StateFailed:
		words = "✗ The session failed."
	case service.StateStopped:
		words = "■ The session stopped."
	default:
		return
	}
	t.add(&Entry{Kind: NoteEntry, raw: withMessage(words, e.Message)})
}

func (t *Transcript) applyPrompt(e service.Event) {
	if pending := t.pending(); pending != nil && Clean(pending.raw) == Clean(e.Text) {
		t.entries = t.entries[:len(t.entries)-1]
	}
	t.add(&Entry{Kind: PromptEntry, raw: e.Text})
	t.plan = nil
}

func (t *Transcript) applyReply(e service.Event) {
	if t.reply == nil {
		t.reply = &Entry{Kind: ReplyEntry}
		t.add(t.reply)
	}
	t.reply.raw += e.Text
	t.reply.changed()
}

func (t *Transcript) applyToolCall(e service.Event) {
	entry := t.tools[e.ToolCall]
	if entry == nil {
		entry = &Entry{Kind: ToolCallEntry}
		entry.Tool.ID = e.ToolCall
		t.tools[e.ToolCall] = entry
		t.add(entry)
	}
	entry.Tool.Title = Clean(e.Title)
	entry.Tool.TitleCut = e.TitleCut
	entry.Tool.Kind = e.ToolKind
	entry.Tool.Status = e.Status
	if e.Content != nil {
		entry.Tool.Content = cleanItems(e.Content)
		entry.Tool.ContentLeftOut = e.ContentLeftOut
	}
	entry.changed()
}

func (t *Transcript) applyPlan(e service.Event) {
	entries := make([]service.PlanEntry, len(e.Entries))
	for i, p := range e.Entries {
		entries[i] = service.PlanEntry{Text: Clean(p.Text), Status: p.Status}
	}
	if t.plan == nil {
		t.plan = &Entry{Kind: PlanEntry}
		t.add(t.plan)
	}
	t.plan.Plan = entries
	t.plan.changed()
}

func (t *Transcript) applyTurnEnd(e service.Event) {
	t.reply, t.plan = nil, nil
	if e.Reason == "finished" {
		return
	}
	words := "Turn ended: " + e.Reason + "."
	if e.Reason == service.ReasonError {
		words = withMessage(words, e.Message)
	}
	t.add(&Entry{Kind: NoteEntry, raw: words})
}

func withMessage(words, message string) string {
	if message == "" {
		return words
	}
	return words + " " + message
}

// add puts entry before the prompt that isn't sent, which stays last.
func (t *Transcript) add(entry *Entry) {
	entry.owner = t
	if entry.Kind != ReplyEntry && (entry.Kind != PromptEntry || entry.Prompt == Sent) {
		t.reply = nil
	}
	if pending := t.pending(); pending != nil {
		t.entries = append(t.entries[:len(t.entries)-1], entry, pending)
		return
	}
	t.entries = append(t.entries, entry)
}

func (t *Transcript) pending() *Entry {
	if n := len(t.entries); n > 0 && t.entries[n-1].Kind == PromptEntry && t.entries[n-1].Prompt != Sent {
		return t.entries[n-1]
	}
	return nil
}

// QueuePrompt adds a prompt that isn't sent yet, and reports whether it did.
// Only one such prompt can be there at a time.
func (t *Transcript) QueuePrompt(text string) bool {
	if t.pending() != nil {
		return false
	}
	t.add(&Entry{Kind: PromptEntry, Prompt: Queued, raw: text})
	return true
}

// Pending returns the prompt that is queued or not known to be sent, or nil.
func (t *Transcript) Pending() *Entry { return t.pending() }

// MarkNotKnown marks the queued prompt as not known to be sent.
func (t *Transcript) MarkNotKnown() {
	if pending := t.pending(); pending != nil {
		pending.Prompt = NotKnown
		pending.changed()
	}
}

// TakeBack removes the prompt that is queued or not known to be sent, and returns its text.
func (t *Transcript) TakeBack() (string, bool) {
	pending := t.pending()
	if pending == nil {
		return "", false
	}
	t.entries = t.entries[:len(t.entries)-1]
	return pending.raw, true
}

func cleanItems(items []content.Item) []content.Item {
	if items == nil {
		return nil
	}
	out := make([]content.Item, len(items))
	for i, item := range items {
		item.Path = Clean(item.Path)
		item.NewText = Clean(item.NewText)
		item.Text = Clean(item.Text)
		item.ContentType = Clean(item.ContentType)
		if item.OldText != nil {
			old := Clean(*item.OldText)
			item.OldText = &old
		}
		out[i] = item
	}
	return out
}

func cleanOptions(options []service.Option) []service.Option {
	out := make([]service.Option, len(options))
	for i, o := range options {
		o.Name = Clean(o.Name)
		out[i] = o
	}
	return out
}
