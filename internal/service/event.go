package service

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/ithinkicam/chorale/internal/content"
)

// State is what a session is doing, in the words clients show.
type State string

// The states a session can be in.
const (
	StateStarting           State = "starting"
	StateReady              State = "ready"
	StateWorking            State = "working"
	StateWaitingForApproval State = "waiting for approval"
	StateStopped            State = "stopped"
	StateFailed             State = "failed"
)

func (s State) final() bool {
	return s == StateStopped || s == StateFailed
}

// The kinds of event.
const (
	KindState               = "state"
	KindPrompt              = "prompt"
	KindReply               = "reply"
	KindThought             = "thought"
	KindToolCall            = "tool_call"
	KindPlan                = "plan"
	KindPermissionRequest   = "permission_request"
	KindPermissionAnswered  = "permission_answered"
	KindPermissionCancelled = "permission_cancelled"
	KindPermissionWithdrawn = "permission_withdrawn"
	KindTurnEnd             = "turn_end"
)

// The reasons a turn ends with besides those an agent's stop reason gives.
const (
	ReasonCancelled = "cancelled"
	ReasonError     = "error"
)

// Event is one numbered thing that happened in a session. Kind says which of the other fields apply.
type Event struct {
	Seq     int64     `json:"seq"`
	Session string    `json:"session"`
	Time    time.Time `json:"time"`
	Kind    string    `json:"kind"`

	State          State   `json:"state,omitempty"`
	Message        string  `json:"message,omitempty"`
	ACPSession     string  `json:"acpSession,omitempty"`
	AdapterVersion *string `json:"adapterVersion,omitempty"`

	Text string `json:"text,omitempty"`

	ToolCall string `json:"toolCall,omitempty"`
	Title    string `json:"title,omitempty"`
	ToolKind string `json:"toolKind,omitempty"`
	Status   string `json:"status,omitempty"`
	TitleCut bool   `json:"titleCut,omitempty"`

	Content        []content.Item `json:"content,omitempty"`
	ContentLeftOut int            `json:"contentLeftOut,omitempty"`

	Entries []PlanEntry `json:"entries,omitempty"`

	Request string   `json:"request,omitempty"`
	Options []Option `json:"options,omitempty"`
	Option  string   `json:"option,omitempty"`

	Reason string `json:"reason,omitempty"`
}

// PlanEntry is one entry of a plan event.
type PlanEntry struct {
	Text   string `json:"text"`
	Status string `json:"status"`
}

// Option is one answer a permission request offers.
type Option struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
}

// MarshalJSON writes the fields an event of its kind has, and no others.
func (e Event) MarshalJSON() ([]byte, error) {
	fields := map[string]any{
		"seq":     e.Seq,
		"session": e.Session,
		"time":    e.Time,
		"kind":    e.Kind,
	}
	switch e.Kind {
	case KindState:
		fields["state"] = e.State
		if e.Message != "" {
			fields["message"] = e.Message
		}
		if e.State == StateReady && e.AdapterVersion != nil {
			fields["acpSession"] = e.ACPSession
			fields["adapterVersion"] = *e.AdapterVersion
		}
	case KindPrompt, KindReply, KindThought:
		fields["text"] = e.Text
	case KindToolCall:
		fields["toolCall"] = e.ToolCall
		fields["title"] = e.Title
		if e.TitleCut {
			fields["titleCut"] = true
		}
		fields["toolKind"] = e.ToolKind
		fields["status"] = e.Status
		if e.Content != nil {
			fields["content"] = e.Content
		}
		if e.ContentLeftOut > 0 {
			fields["contentLeftOut"] = e.ContentLeftOut
		}
	case KindPlan:
		entries := e.Entries
		if entries == nil {
			entries = []PlanEntry{}
		}
		fields["entries"] = entries
	case KindPermissionRequest:
		fields["request"] = e.Request
		fields["toolCall"] = e.ToolCall
		fields["title"] = e.Title
		if e.TitleCut {
			fields["titleCut"] = true
		}
		fields["content"] = e.Content
		if e.ContentLeftOut > 0 {
			fields["contentLeftOut"] = e.ContentLeftOut
		}
		fields["options"] = e.Options
	case KindPermissionAnswered:
		fields["request"] = e.Request
		fields["option"] = e.Option
	case KindPermissionCancelled, KindPermissionWithdrawn:
		fields["request"] = e.Request
	case KindTurnEnd:
		fields["reason"] = e.Reason
		if e.Reason == ReasonError {
			fields["message"] = e.Message
		}
	default:
		return nil, fmt.Errorf("unknown event kind %q", e.Kind)
	}
	return json.Marshal(fields)
}

// The service's own error codes.
const (
	CodeNoSession      = -32001
	CodeWrongState     = -32002
	CodeSessionRunning = -32003
	CodeNoRequest      = -32004
	CodeNoOption       = -32005
	CodeRequestDone    = -32006
	CodeBadFolder      = -32007
	CodeUntrusted      = -32008
	CodePromptTooLong  = -32009
)

// Error is a refusal with its JSON-RPC code and a message in plain words.
type Error struct {
	Code    int
	Message string
}

func (e *Error) Error() string {
	return e.Message
}

func wrongState(s State) *Error {
	return &Error{Code: CodeWrongState, Message: fmt.Sprintf("The session is %s.", s)}
}
