// Package fakeagent is a scripted ACP agent for Chorale's tests.
package fakeagent

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

// DefaultSessionID is the session identifier the agent gives when its script names none.
const DefaultSessionID = "fake-session-1"

// StepKind names what a step does.
type StepKind string

// The kinds of step a script can hold.
const (
	StepReply             StepKind = "reply"
	StepThought           StepKind = "thought"
	StepToolCall          StepKind = "tool_call"
	StepToolUpdate        StepKind = "tool_update"
	StepPlan              StepKind = "plan"
	StepUpdate            StepKind = "update"
	StepPermission        StepKind = "permission"
	StepError             StepKind = "error"
	StepStop              StepKind = "stop"
	StepChildIgnoringTerm StepKind = "child_ignoring_term"
	StepChildSlowTerm     StepKind = "child_slow_term"
	StepChildAnswering    StepKind = "child_answering"
	StepStderr            StepKind = "stderr"
	StepPause             StepKind = "pause"
	StepWaitForFile       StepKind = "wait_for_file"
	StepExit              StepKind = "exit"
	StepIgnore            StepKind = "ignore"
	StepCloseOutput       StepKind = "close_output"
)

// WaitForFileLimit is how long a wait_for_file step waits for its file before it fails.
var WaitForFileLimit = 10 * time.Second

var promptOnly = map[StepKind]bool{
	StepReply:      true,
	StepThought:    true,
	StepToolCall:   true,
	StepToolUpdate: true,
	StepPlan:       true,
	StepUpdate:     true,
	StepPermission: true,
	StepStop:       true,
}

var stopReasons = map[string]bool{
	"end_turn":          true,
	"max_tokens":        true,
	"max_turn_requests": true,
	"refusal":           true,
	"cancelled":         true,
}

// Script is what the fake agent does at each point of a session.
type Script struct {
	Record     string     `json:"record"`
	SessionID  string     `json:"session_id"`
	AgentInfo  *AgentInfo `json:"agent_info"`
	Initialize []Step     `json:"initialize"`
	NewSession []Step     `json:"new_session"`
	SetMode    []Step     `json:"set_mode"`
	Prompts    []Prompt   `json:"prompts"`
}

// AgentInfo is the name and version the agent reports from initialize.
type AgentInfo struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

// Prompt is the steps for one prompt, and the steps that run once the prompt is cancelled.
// Prompts past the end of a script follow its last entry.
type Prompt struct {
	Steps    []Step `json:"steps"`
	OnCancel []Step `json:"on_cancel"`
}

// Step is one thing the agent does. Kind says which of the other fields apply.
type Step struct {
	Kind       StepKind
	Text       string
	ToolCall   *ToolCall
	Plan       []PlanEntry
	Update     json.RawMessage
	Permission *Permission
	Error      *Error
	StopReason string
	Answer     *Answer
	Pause      time.Duration
	Path       string
	ExitCode   int
}

// ToolCall is a tool call to report, or an update to one that leaves out what doesn't change.
// Content is a list of ACP tool call content items, sent as written. Left out, none is sent,
// and an empty list is sent as an empty list.
type ToolCall struct {
	ID      string           `json:"id"`
	Title   string           `json:"title"`
	Kind    string           `json:"kind"`
	Status  string           `json:"status"`
	Content *json.RawMessage `json:"content"`
}

// PlanEntry is one entry of a plan.
type PlanEntry struct {
	Content  string `json:"content"`
	Priority string `json:"priority"`
	Status   string `json:"status"`
}

// Permission is a permission request the agent sends and, unless NoWait, waits on.
// Content is sent as the content of the request's tool call, in the form ToolCall.Content has.
type Permission struct {
	ToolCall string           `json:"tool_call"`
	Title    string           `json:"title"`
	Kind     string           `json:"kind"`
	Options  []Option         `json:"options"`
	NoWait   bool             `json:"no_wait"`
	Content  *json.RawMessage `json:"content"`
}

// Option is one answer a permission request offers.
type Option struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
}

// Error is an error the agent answers a request with. A zero Code means -32603.
type Error struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

// Answer is what a child answering a permission request connects to and chooses.
type Answer struct {
	Socket   string `json:"socket"`
	Option   string `json:"option"`
	Detached bool   `json:"detached"`
}

// ReadScript reads and checks the script in the file at path.
func ReadScript(path string) (*Script, error) {
	data, err := os.ReadFile(path) //nolint:gosec // the script the test names
	if err != nil {
		return nil, err
	}
	return ParseScript(data)
}

// ParseScript reads and checks a script.
func ParseScript(data []byte) (*Script, error) {
	var s Script
	if err := decodeStrict(data, &s); err != nil {
		return nil, fmt.Errorf("invalid script: %w", err)
	}
	if s.Record == "" {
		return nil, errors.New("invalid script: no record folder")
	}
	if !filepath.IsAbs(s.Record) {
		return nil, fmt.Errorf("invalid script: record folder %q is not absolute", s.Record)
	}
	if s.SessionID == "" {
		s.SessionID = DefaultSessionID
	}
	sections := []section{
		{"initialize", s.Initialize, false},
		{"new_session", s.NewSession, false},
		{"set_mode", s.SetMode, false},
	}
	for _, p := range s.Prompts {
		sections = append(sections, section{"prompt", p.Steps, true}, section{"on_cancel", p.OnCancel, true})
	}
	for _, sec := range sections {
		for _, step := range sec.steps {
			if !sec.prompt && promptOnly[step.Kind] {
				return nil, fmt.Errorf("invalid script: step %q in %s, which only a prompt can hold", step.Kind, sec.name)
			}
		}
	}
	return &s, nil
}

type section struct {
	name   string
	steps  []Step
	prompt bool
}

// UnmarshalJSON reads a step written as an object with one member, named after its kind.
func (s *Step) UnmarshalJSON(data []byte) error {
	var members map[string]json.RawMessage
	if err := json.Unmarshal(data, &members); err != nil {
		return err
	}
	if len(members) != 1 {
		return fmt.Errorf("a step must have exactly one member, found %d", len(members))
	}
	for name, body := range members {
		step, err := parseStep(StepKind(name), body)
		if err != nil {
			return err
		}
		*s = step
	}
	return nil
}

func parseStep(kind StepKind, body json.RawMessage) (Step, error) {
	step := Step{Kind: kind}
	var err error
	switch kind {
	case StepReply, StepThought, StepStderr:
		err = decodeStrict(body, &step.Text)
	case StepToolCall, StepToolUpdate:
		step.ToolCall = &ToolCall{}
		err = decodeStrict(body, step.ToolCall)
	case StepPlan:
		err = decodeStrict(body, &step.Plan)
	case StepUpdate:
		step.Update = body
	case StepPermission:
		step.Permission = &Permission{}
		if err = decodeStrict(body, step.Permission); err == nil && len(step.Permission.Options) == 0 {
			err = errors.New("a permission step needs options")
		}
	case StepError:
		step.Error = &Error{}
		if err = decodeStrict(body, step.Error); err == nil && step.Error.Message == "" {
			err = errors.New("an error step needs a message")
		}
	case StepStop:
		if err = decodeStrict(body, &step.StopReason); err == nil && !stopReasons[step.StopReason] {
			err = fmt.Errorf("unknown stop reason %q", step.StopReason)
		}
	case StepChildAnswering:
		step.Answer = &Answer{}
		if err = decodeStrict(body, step.Answer); err == nil && !filepath.IsAbs(step.Answer.Socket) {
			err = fmt.Errorf("socket %q is not absolute", step.Answer.Socket)
		}
	case StepPause, StepChildSlowTerm:
		var text string
		if err = decodeStrict(body, &text); err == nil {
			step.Pause, err = time.ParseDuration(text)
		}
	case StepWaitForFile:
		if err = decodeStrict(body, &step.Path); err == nil && !filepath.IsAbs(step.Path) {
			err = fmt.Errorf("path %q is not absolute", step.Path)
		}
	case StepExit:
		err = decodeStrict(body, &step.ExitCode)
	case StepChildIgnoringTerm, StepIgnore, StepCloseOutput:
		err = decodeStrict(body, &struct{}{})
	default:
		return Step{}, fmt.Errorf("unknown step %q", kind)
	}
	if err != nil {
		return Step{}, fmt.Errorf("step %q: %w", kind, err)
	}
	return step, nil
}

func decodeStrict(data []byte, v any) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return err
	}
	if dec.More() {
		return errors.New("more than one JSON value")
	}
	return nil
}
