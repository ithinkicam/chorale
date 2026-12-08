package service

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"

	"github.com/ithinkicam/chorale/internal/content"
)

// TurnOutcome is how a prompt sent to the adapter ended. Reason is in words. Lost means the
// call ended with no answer from the adapter, such as when it exited, and ends nothing by itself.
type TurnOutcome struct {
	Reason  string
	Message string
	Lost    bool
}

// PermissionInput is a permission request as the adapter asked it.
type PermissionInput struct {
	ToolCall string
	Title    string
	Content  []content.Item
	Options  []Option
}

// Approval is a permission request that waits for an answer.
type Approval struct {
	Session string   `json:"session"`
	Request string   `json:"request"`
	Title   string   `json:"title"`
	Options []Option `json:"options"`
}

type eventSink interface {
	Append(Event) (Event, error)
	Send(Event) Event
}

type sessionDeps struct {
	Prompt      func(ctx context.Context, text string) TurnOutcome
	Cancel      func()
	StopAdapter func()
	Log         func(message string)
}

type answer struct {
	option    string
	cancelled bool
}

type pendingRequest struct {
	approval Approval
	reply    chan answer
}

// Session is one agent session and the rules for what can happen to it next.
type Session struct {
	id     string
	folder string
	deps   sessionDeps
	ctx    context.Context
	end    context.CancelFunc
	events eventSink

	mu          sync.Mutex
	state       State
	cancelling  bool
	stopping    bool
	stopped     chan struct{}
	pending     []*pendingRequest
	resolved    map[string]bool
	nextRequest int
	unrecorded  bool
	// turn counts the turns started.
	turn int
	// failing is the message Fail gives.
	failing string
	// recordedCalls holds the tool calls with an event already recorded.
	recordedCalls map[string]bool
}

func newSession(id, folder string, events eventSink, deps sessionDeps) *Session {
	ctx, end := context.WithCancel(context.Background())
	s := &Session{
		id:       id,
		folder:   folder,
		deps:     deps,
		ctx:      ctx,
		end:      end,
		events:   events,
		stopped:  make(chan struct{}),
		resolved: make(map[string]bool),
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.setState(Event{State: StateStarting})
	return s
}

func endedSession(id, folder string, state State, events eventSink) *Session {
	ctx, end := context.WithCancel(context.Background())
	end()
	return &Session{
		id:       id,
		folder:   folder,
		ctx:      ctx,
		end:      end,
		events:   events,
		state:    state,
		stopped:  make(chan struct{}),
		resolved: make(map[string]bool),
	}
}

// State returns the session's state.
func (s *Session) State() State {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state
}

// Context returns a context that ends when the session is stopped or fails.
func (s *Session) Context() context.Context {
	return s.ctx
}

// Ready moves a starting session to ready. It does nothing once the session is stopping or has ended.
func (s *Session) Ready(acpSession, adapterVersion string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state != StateStarting || s.stopping {
		return
	}
	s.setState(Event{State: StateReady, ACPSession: acpSession, AdapterVersion: &adapterVersion})
}

// Fail ends the session with message. It does nothing once the session is stopping or has ended.
func (s *Session) Fail(message string) {
	message = content.Strip(message)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state.final() || s.stopping {
		return
	}
	s.failing = message
	s.end()
	s.withdraw()
	s.setState(Event{State: StateFailed, Message: message})
}

// Exited ends the session after its adapter exited without being asked to.
func (s *Session) Exited(message string) {
	s.Fail(message)
}

// MaxPromptBytes is the longest prompt a session accepts.
const MaxPromptBytes = 1 << 20

// Prompt sends text to the adapter as the next turn.
func (s *Session) Prompt(text string) error {
	if len(text) > MaxPromptBytes {
		return &Error{Code: CodePromptTooLong, Message: fmt.Sprintf("The prompt is too long: it is %d bytes, and a prompt can be at most %d bytes.", len(text), MaxPromptBytes)}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopping || s.state != StateReady {
		return wrongState(s.state)
	}
	s.append(Event{Kind: KindPrompt, Text: text})
	s.setState(Event{State: StateWorking})
	if s.state.final() {
		return wrongState(s.state)
	}
	s.turn++
	go func() { s.endTurn(s.deps.Prompt(s.ctx, text)) }()
	return nil
}

// Report records something the adapter reported during a turn. It does nothing outside a turn.
func (s *Session) Report(e Event) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.inTurn() {
		return
	}
	s.append(e)
}

// ReportToolCall records a tool call the adapter reported during a turn, with its current content.
// The first event recorded for a tool call carries its content, and a later one only when changed
// says the adapter replaced it. It does nothing outside a turn.
func (s *Session) ReportToolCall(e Event, current []content.Item, changed bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.inTurn() {
		return
	}
	e.Title, e.TitleCut = content.Clean(e.Title, content.TextBudget)
	if s.recordedCalls == nil {
		s.recordedCalls = make(map[string]bool)
	}
	if changed || !s.recordedCalls[e.ToolCall] {
		e.Content = current
		if e.Content == nil {
			e.Content = []content.Item{}
		}
		e.Content, e.ContentLeftOut = content.Limit(e.Content)
	}
	s.recordedCalls[e.ToolCall] = true
	e.ToolCall = content.BoundID(e.ToolCall)
	s.append(e)
}

func (s *Session) inTurn() bool {
	return !s.stopping && (s.state == StateWorking || s.state == StateWaitingForApproval)
}

func (s *Session) endTurn(o TurnOutcome) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cancelling = false
	if o.Lost || s.stopping || s.state.final() {
		return
	}
	end := Event{Kind: KindTurnEnd, Reason: o.Reason}
	if o.Reason == ReasonError {
		end.Message = content.Strip(o.Message)
	}
	s.append(end)
	s.setState(Event{State: StateReady})
}

// Cancel asks the adapter to end the current turn, then cancels every waiting permission request.
func (s *Session) Cancel() error {
	s.mu.Lock()
	if s.stopping || (s.state != StateWorking && s.state != StateWaitingForApproval) {
		defer s.mu.Unlock()
		return wrongState(s.state)
	}
	if s.cancelling {
		s.mu.Unlock()
		return nil
	}
	s.cancelling = true
	turn := s.turn
	s.mu.Unlock()
	s.deps.Cancel()
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.cancelling || s.turn != turn {
		return nil
	}
	s.resolveAll(answer{cancelled: true}, KindPermissionCancelled)
	return nil
}

// Stop stops the adapter and ends the session. A Stop while another is under way waits for it, then fails.
func (s *Session) Stop() error {
	s.mu.Lock()
	if s.stopping {
		stopped := s.stopped
		s.mu.Unlock()
		<-stopped
		return wrongState(StateStopped)
	}
	if s.state.final() {
		defer s.mu.Unlock()
		return wrongState(s.state)
	}
	s.stopping = true
	s.end()
	s.withdraw()
	s.mu.Unlock()

	s.deps.StopAdapter()

	s.mu.Lock()
	defer s.mu.Unlock()
	s.setState(Event{State: StateStopped})
	close(s.stopped)
	return nil
}

// RequestPermission records a permission request from the adapter and waits for its answer.
// It reports cancelled when the turn is cancelled, the session ends or ctx ends first. Only a
// ctx cancelled outright returns the session to working: a lost connection leaves the state to
// the session's end.
func (s *Session) RequestPermission(ctx context.Context, in PermissionInput) (string, bool) {
	s.mu.Lock()
	if s.stopping || s.state.final() {
		s.mu.Unlock()
		return "", true
	}
	s.nextRequest++
	title, titleCut := content.Clean(in.Title, content.TextBudget)
	items, leftOut := content.Limit(in.Content)
	options := make([]Option, len(in.Options))
	for i, o := range in.Options {
		options[i] = Option{ID: o.ID, Name: content.Strip(o.Name), Kind: o.Kind}
	}
	p := &pendingRequest{
		approval: Approval{
			Session: s.id,
			Request: fmt.Sprintf("%s-r%d", s.id, s.nextRequest),
			Title:   title,
			Options: options,
		},
		reply: make(chan answer, 1),
	}
	s.append(Event{
		Kind:           KindPermissionRequest,
		Request:        p.approval.Request,
		ToolCall:       content.BoundID(in.ToolCall),
		Title:          title,
		TitleCut:       titleCut,
		Content:        items,
		ContentLeftOut: leftOut,
		Options:        p.approval.Options,
	})
	if s.stopping || s.state.final() {
		s.resolved[p.approval.Request] = true
		s.mu.Unlock()
		return "", true
	}
	if s.cancelling {
		s.resolve(p, answer{cancelled: true}, Event{Kind: KindPermissionCancelled, Request: p.approval.Request})
		s.mu.Unlock()
		return "", true
	}
	s.pending = append(s.pending, p)
	if s.state == StateWorking {
		s.setState(Event{State: StateWaitingForApproval})
	}
	s.mu.Unlock()

	select {
	case a := <-p.reply:
		return a.option, a.cancelled
	case <-ctx.Done():
		s.mu.Lock()
		defer s.mu.Unlock()
		if i := slices.Index(s.pending, p); i >= 0 {
			s.pending = slices.Delete(s.pending, i, i+1)
			s.resolve(p, answer{cancelled: true}, Event{Kind: KindPermissionWithdrawn, Request: p.approval.Request})
			if errors.Is(context.Cause(ctx), context.Canceled) {
				s.backToWorking()
			}
		}
		return "", true
	}
}

// Answer answers the waiting permission request with the option it offered.
func (s *Session) Answer(request, option string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := slices.IndexFunc(s.pending, func(p *pendingRequest) bool { return p.approval.Request == request })
	if i >= 0 && s.cancelling {
		return &Error{Code: CodeRequestDone, Message: fmt.Sprintf("The permission request %s was already answered, cancelled or withdrawn.", request)}
	}
	if i < 0 {
		if s.resolved[request] {
			return &Error{Code: CodeRequestDone, Message: fmt.Sprintf("The permission request %s was already answered, cancelled or withdrawn.", request)}
		}
		return &Error{Code: CodeNoRequest, Message: fmt.Sprintf("No permission request has the identifier %s.", request)}
	}
	p := s.pending[i]
	if !slices.ContainsFunc(p.approval.Options, func(o Option) bool { return o.ID == option }) {
		return &Error{Code: CodeNoOption, Message: fmt.Sprintf("The permission request %s has no option %s.", request, option)}
	}
	s.pending = slices.Delete(s.pending, i, i+1)
	s.resolve(p, answer{option: option}, Event{Kind: KindPermissionAnswered, Request: request, Option: option})
	s.backToWorking()
	return nil
}

// Approvals returns the session's waiting permission requests, oldest first.
func (s *Session) Approvals() []Approval {
	s.mu.Lock()
	defer s.mu.Unlock()
	approvals := make([]Approval, 0, len(s.pending))
	for _, p := range s.pending {
		approvals = append(approvals, p.approval)
	}
	return approvals
}

func (s *Session) backToWorking() {
	if len(s.pending) == 0 && !s.cancelling && !s.stopping && s.state == StateWaitingForApproval {
		s.setState(Event{State: StateWorking})
	}
}

func (s *Session) withdraw() {
	s.resolveAll(answer{cancelled: true}, KindPermissionWithdrawn)
}

// resolveAll takes each waiting request out before resolving it, so a failed write that
// withdraws the rest never reaches one twice.
func (s *Session) resolveAll(a answer, kind string) {
	for len(s.pending) > 0 {
		p := s.pending[0]
		s.pending = s.pending[1:]
		s.resolve(p, a, Event{Kind: kind, Request: p.approval.Request})
	}
	s.pending = nil
}

func (s *Session) resolve(p *pendingRequest, a answer, e Event) {
	if s.resolved[p.approval.Request] {
		return
	}
	s.resolved[p.approval.Request] = true
	p.reply <- a
	if !s.state.final() {
		s.append(e)
	}
}

func (s *Session) setState(e Event) {
	if s.state.final() {
		return
	}
	e.Kind = KindState
	s.state = e.State
	s.append(e)
}

func (s *Session) append(e Event) {
	e.Session = s.id
	if s.unrecorded {
		s.events.Send(e)
		return
	}
	if _, err := s.events.Append(e); err != nil {
		s.transcriptFailed(err)
		if e.Kind == KindState && e.State.final() {
			s.events.Send(e)
		}
	}
}

func (s *Session) transcriptFailed(err error) {
	s.unrecorded = true
	message := fmt.Sprintf("The transcript couldn't be written: %v.", err)
	if s.deps.Log != nil {
		s.deps.Log(message)
	}
	if s.stopping || s.state.final() {
		return
	}
	if s.failing != "" {
		message = s.failing
	}
	s.end()
	s.withdraw()
	s.setState(Event{State: StateFailed, Message: message})
	go s.deps.StopAdapter()
}
