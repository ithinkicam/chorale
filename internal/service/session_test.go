package service

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

const waitLimit = 5 * time.Second

type recordingSink struct {
	mu      sync.Mutex
	events  []Event
	fail    error
	failsOn func(Event) bool
}

func (r *recordingSink) Append(e Event) (Event, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.fail != nil && (r.failsOn == nil || r.failsOn(e)) {
		return Event{}, r.fail
	}
	r.events = append(r.events, e)
	return e, nil
}

func (r *recordingSink) Send(e Event) Event {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.events = append(r.events, e)
	return e
}

func (r *recordingSink) failWith(err error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.fail = err
}

func (r *recordingSink) failOn(match func(Event) bool, err error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.fail, r.failsOn = err, match
}

func (r *recordingSink) all() []Event {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.events)
}

func (r *recordingSink) states() []State {
	var states []State
	for _, e := range r.all() {
		if e.Kind == KindState {
			states = append(states, e.State)
		}
	}
	return states
}

func (r *recordingSink) kinds() []string {
	var kinds []string
	for _, e := range r.all() {
		kinds = append(kinds, e.Kind)
	}
	return kinds
}

type fakeAgent struct {
	prompts    chan string
	outcomes   chan TurnOutcome
	cancels    chan struct{}
	stopCalls  chan struct{}
	stopResume chan struct{}
	quit       chan struct{}
}

func newFakeAgent() *fakeAgent {
	return &fakeAgent{
		prompts:    make(chan string, 4),
		outcomes:   make(chan TurnOutcome, 4),
		cancels:    make(chan struct{}, 4),
		stopCalls:  make(chan struct{}, 4),
		stopResume: make(chan struct{}),
		quit:       make(chan struct{}),
	}
}

func (a *fakeAgent) deps() sessionDeps {
	return sessionDeps{
		Prompt: func(_ context.Context, text string) TurnOutcome {
			a.prompts <- text
			select {
			case o := <-a.outcomes:
				return o
			case <-a.quit:
				return TurnOutcome{Lost: true}
			}
		},
		Cancel: func() { a.cancels <- struct{}{} },
		StopAdapter: func() {
			a.stopCalls <- struct{}{}
			<-a.stopResume
		},
	}
}

type harness struct {
	t       *testing.T
	sink    *recordingSink
	agent   *fakeAgent
	s       *Session
	release sync.Once
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	h := &harness{t: t, sink: &recordingSink{}, agent: newFakeAgent()}
	h.s = newSession("s-1", "/work/project", h.sink, h.agent.deps())
	t.Cleanup(h.releaseStop)
	t.Cleanup(func() { close(h.agent.quit) })
	return h
}

func (h *harness) releaseStop() {
	h.release.Do(func() { close(h.agent.stopResume) })
}

func (h *harness) ready() {
	h.t.Helper()
	h.s.Ready("acp-1", "0.114.0")
}

func (h *harness) working() {
	h.t.Helper()
	h.ready()
	if err := h.s.Prompt("go"); err != nil {
		h.t.Fatalf("Prompt returned %v, want no error", err)
	}
	h.waitPrompt()
}

func (h *harness) waitPrompt() string {
	h.t.Helper()
	select {
	case text := <-h.agent.prompts:
		return text
	case <-time.After(waitLimit):
		h.t.Fatal("the agent was never sent the prompt")
		return ""
	}
}

type permissionResult struct {
	option    string
	cancelled bool
}

func (h *harness) askPermission(toolCall string) (string, <-chan permissionResult) {
	h.t.Helper()
	before := len(h.s.Approvals())
	results := make(chan permissionResult, 1)
	go func() {
		option, cancelled := h.s.RequestPermission(context.Background(), PermissionInput{
			ToolCall: toolCall,
			Title:    "Run " + toolCall,
			Options: []Option{
				{ID: "allow", Name: "Allow once", Kind: "allow_once"},
				{ID: "reject", Name: "Reject", Kind: "reject_once"},
			},
		})
		results <- permissionResult{option: option, cancelled: cancelled}
	}()
	deadline := time.Now().Add(waitLimit)
	for {
		approvals := h.s.Approvals()
		if len(approvals) > before {
			return approvals[len(approvals)-1].Request, results
		}
		if time.Now().After(deadline) {
			h.t.Fatal("the permission request never became pending")
		}
		time.Sleep(time.Millisecond)
	}
}

func (h *harness) waitFor(cond func() bool, what string) {
	h.t.Helper()
	deadline := time.Now().Add(waitLimit)
	for !cond() {
		if time.Now().After(deadline) {
			h.t.Fatalf("waited for %s", what)
		}
		time.Sleep(time.Millisecond)
	}
}

func (h *harness) finishTurn(o TurnOutcome) {
	h.t.Helper()
	before := len(h.sink.all())
	h.agent.outcomes <- o
	if o.Lost {
		h.settle()
		return
	}
	h.waitFor(func() bool { return len(h.sink.all()) > before }, "the turn to end")
}

func (h *harness) finishIgnoredTurn(o TurnOutcome) {
	h.t.Helper()
	h.agent.outcomes <- o
	h.settle()
}

func (h *harness) settle() {
	h.t.Helper()
	h.waitFor(func() bool { return len(h.agent.outcomes) == 0 }, "the session to take the outcome")
	time.Sleep(50 * time.Millisecond)
}

func waitResult(t *testing.T, results <-chan permissionResult) permissionResult {
	t.Helper()
	select {
	case r := <-results:
		return r
	case <-time.After(waitLimit):
		t.Fatal("the permission request was never resolved")
		return permissionResult{}
	}
}

func assertCode(t *testing.T, err error, code int, mentions string) {
	t.Helper()
	var se *Error
	if !errors.As(err, &se) {
		t.Fatalf("returned %v, want a service error with code %d", err, code)
	}
	if se.Code != code {
		t.Errorf("returned code %d (%q), want %d", se.Code, se.Message, code)
	}
	if !strings.Contains(se.Message, mentions) {
		t.Errorf("returned %q, want it to mention %q", se.Message, mentions)
	}
}

func assertStates(t *testing.T, sink *recordingSink, want ...State) {
	t.Helper()
	if got := sink.states(); !slices.Equal(got, want) {
		t.Errorf("states are %q, want %q", got, want)
	}
}

func TestASessionBeginsStarting(t *testing.T) {
	h := newHarness(t)

	if got := h.s.State(); got != StateStarting {
		t.Errorf("state is %q, want %q", got, StateStarting)
	}
	events := h.sink.all()
	if len(events) != 1 || events[0].Kind != KindState || events[0].State != StateStarting || events[0].Session != "s-1" {
		t.Errorf("events are %+v, want one starting state for s-1", events)
	}
}

func TestReadyCarriesTheACPSessionAndAdapterVersion(t *testing.T) {
	h := newHarness(t)
	h.ready()

	events := h.sink.all()
	last := events[len(events)-1]
	if last.State != StateReady || last.ACPSession != "acp-1" || last.AdapterVersion == nil || *last.AdapterVersion != "0.114.0" {
		t.Errorf("the last event is %+v, want ready with acp-1 and 0.114.0", last)
	}
}

func TestAnUnknownAdapterVersionIsEmpty(t *testing.T) {
	h := newHarness(t)
	h.s.Ready("acp-1", "")

	last := h.sink.all()[len(h.sink.all())-1]
	if last.AdapterVersion == nil || *last.AdapterVersion != "" {
		t.Errorf("the ready event's adapter version is %v, want an empty string that is present", last.AdapterVersion)
	}
}

func TestAPromptMakesTheSessionWorking(t *testing.T) {
	h := newHarness(t)
	h.ready()

	if err := h.s.Prompt("Say hello"); err != nil {
		t.Fatalf("Prompt returned %v, want no error", err)
	}
	if got := h.waitPrompt(); got != "Say hello" {
		t.Errorf("the agent got %q, want %q", got, "Say hello")
	}
	events := h.sink.all()
	tail := events[len(events)-2:]
	if tail[0].Kind != KindPrompt || tail[0].Text != "Say hello" || tail[1].State != StateWorking {
		t.Errorf("the last events are %+v, want the prompt then working", tail)
	}
}

func TestTheEndOfATurnMakesTheSessionReady(t *testing.T) {
	h := newHarness(t)
	h.working()
	h.finishTurn(TurnOutcome{Reason: "finished"})

	h.waitFor(func() bool { return h.s.State() == StateReady }, "ready")
	events := h.sink.all()
	tail := events[len(events)-2:]
	if tail[0].Kind != KindTurnEnd || tail[0].Reason != "finished" || tail[1].State != StateReady {
		t.Errorf("the last events are %+v, want turn_end finished then ready", tail)
	}
}

func TestAnAdapterErrorEndsTheTurnAndTheSessionStaysUsable(t *testing.T) {
	h := newHarness(t)
	h.working()
	h.finishTurn(TurnOutcome{Reason: ReasonError, Message: "Usage limit reached"})

	h.waitFor(func() bool { return h.s.State() == StateReady }, "ready")
	events := h.sink.all()
	tail := events[len(events)-2:]
	if tail[0].Kind != KindTurnEnd || tail[0].Reason != ReasonError || tail[0].Message != "Usage limit reached" || tail[1].State != StateReady {
		t.Errorf("the last events are %+v, want turn_end error with the message then ready", tail)
	}
	if err := h.s.Prompt("again"); err != nil {
		t.Errorf("a prompt after an adapter error returned %v, want no error", err)
	}
}

func TestAPermissionRequestWaitsAndIsAnswered(t *testing.T) {
	h := newHarness(t)
	h.working()

	request, results := h.askPermission("call_1")
	if got := h.s.State(); got != StateWaitingForApproval {
		t.Errorf("state is %q, want %q", got, StateWaitingForApproval)
	}
	if err := h.s.Answer(request, "allow"); err != nil {
		t.Fatalf("Answer returned %v, want no error", err)
	}
	if r := waitResult(t, results); r.cancelled || r.option != "allow" {
		t.Errorf("the request was resolved with %+v, want option allow", r)
	}
	assertStates(t, h.sink, StateStarting, StateReady, StateWorking, StateWaitingForApproval, StateWorking)
	kinds := h.sink.kinds()
	if !slices.Contains(kinds, KindPermissionRequest) || !slices.Contains(kinds, KindPermissionAnswered) {
		t.Errorf("event kinds are %q, want a permission request and its answer", kinds)
	}
	if got := len(h.s.Approvals()); got != 0 {
		t.Errorf("%d approvals still wait, want none", got)
	}
}

func TestTheSessionWaitsUntilTheLastRequestIsAnswered(t *testing.T) {
	h := newHarness(t)
	h.working()

	first, _ := h.askPermission("call_1")
	second, _ := h.askPermission("call_2")
	if err := h.s.Answer(first, "allow"); err != nil {
		t.Fatalf("Answer returned %v, want no error", err)
	}
	if got := h.s.State(); got != StateWaitingForApproval {
		t.Errorf("state after one of two answers is %q, want %q", got, StateWaitingForApproval)
	}
	if err := h.s.Answer(second, "reject"); err != nil {
		t.Fatalf("Answer returned %v, want no error", err)
	}
	assertStates(t, h.sink, StateStarting, StateReady, StateWorking, StateWaitingForApproval, StateWorking)
}

func TestApprovalsAreListedOldestFirst(t *testing.T) {
	h := newHarness(t)
	h.working()

	first, _ := h.askPermission("call_1")
	second, _ := h.askPermission("call_2")
	approvals := h.s.Approvals()
	if len(approvals) != 2 || approvals[0].Request != first || approvals[1].Request != second {
		t.Fatalf("approvals are %+v, want %s then %s", approvals, first, second)
	}
	if approvals[0].Session != "s-1" || approvals[0].Title != "Run call_1" || len(approvals[0].Options) != 2 {
		t.Errorf("the first approval is %+v, want s-1's call_1 with two options", approvals[0])
	}
	if first == second {
		t.Errorf("both requests have the identifier %q, want distinct ones", first)
	}
}

func TestAnswersAreChecked(t *testing.T) {
	h := newHarness(t)
	h.working()
	request, _ := h.askPermission("call_1")

	assertCode(t, h.s.Answer("nope", "allow"), CodeNoRequest, "nope")
	assertCode(t, h.s.Answer(request, "maybe"), CodeNoOption, "maybe")
	if err := h.s.Answer(request, "allow"); err != nil {
		t.Fatalf("Answer returned %v, want no error", err)
	}
	assertCode(t, h.s.Answer(request, "allow"), CodeRequestDone, request)
}

func TestCancellingWhileWaitingKeepsTheStateAndCancelsTheRequests(t *testing.T) {
	h := newHarness(t)
	h.working()
	first, firstResult := h.askPermission("call_1")
	_, secondResult := h.askPermission("call_2")

	if err := h.s.Cancel(); err != nil {
		t.Fatalf("Cancel returned %v, want no error", err)
	}
	for _, results := range []<-chan permissionResult{firstResult, secondResult} {
		if r := waitResult(t, results); !r.cancelled {
			t.Errorf("a waiting request was resolved with %+v, want cancelled", r)
		}
	}
	select {
	case <-h.agent.cancels:
	case <-time.After(waitLimit):
		t.Fatal("the agent was never told to cancel")
	}
	if got := h.s.State(); got != StateWaitingForApproval {
		t.Errorf("state while cancelling is %q, want it kept as %q", got, StateWaitingForApproval)
	}
	assertCode(t, h.s.Answer(first, "allow"), CodeRequestDone, first)

	h.finishTurn(TurnOutcome{Reason: ReasonCancelled})
	h.waitFor(func() bool { return h.s.State() == StateReady }, "ready")
	assertStates(t, h.sink, StateStarting, StateReady, StateWorking, StateWaitingForApproval, StateReady)
	cancelled := 0
	for _, e := range h.sink.all() {
		if e.Kind == KindPermissionCancelled {
			cancelled++
		}
	}
	if cancelled != 2 {
		t.Errorf("found %d permission_cancelled events, want 2", cancelled)
	}
	last := h.sink.all()
	if end := last[len(last)-2]; end.Kind != KindTurnEnd || end.Reason != ReasonCancelled {
		t.Errorf("the turn ended with %+v, want turn_end cancelled", end)
	}
}

func TestTheCancellingWindow(t *testing.T) {
	h := newHarness(t)
	h.working()

	if err := h.s.Cancel(); err != nil {
		t.Fatalf("Cancel returned %v, want no error", err)
	}
	if err := h.s.Cancel(); err != nil {
		t.Errorf("a second Cancel returned %v, want no error", err)
	}
	time.Sleep(20 * time.Millisecond)
	if got := len(h.agent.cancels); got != 1 {
		t.Errorf("the agent was told to cancel %d times, want once", got)
	}

	option, cancelled := h.s.RequestPermission(context.Background(), PermissionInput{
		ToolCall: "call_9",
		Title:    "one more",
		Options:  []Option{{ID: "allow", Name: "Allow once", Kind: "allow_once"}},
	})
	if !cancelled || option != "" {
		t.Errorf("a request while cancelling was resolved with %q, %v, want cancelled at once", option, cancelled)
	}
	if got := len(h.s.Approvals()); got != 0 {
		t.Errorf("%d approvals wait while cancelling, want none", got)
	}
	kinds := h.sink.kinds()
	if n := len(kinds); n < 2 || kinds[n-2] != KindPermissionRequest || kinds[n-1] != KindPermissionCancelled {
		t.Errorf("event kinds end %q, want a permission request then its cancellation", kinds)
	}
	assertStates(t, h.sink, StateStarting, StateReady, StateWorking)

	h.finishTurn(TurnOutcome{Reason: ReasonCancelled})
	h.waitFor(func() bool { return h.s.State() == StateReady }, "ready")

	if err := h.s.Prompt("next"); err != nil {
		t.Fatalf("Prompt returned %v, want no error", err)
	}
	h.waitPrompt()
	h.askPermission("call_10")
	if got := h.s.State(); got != StateWaitingForApproval {
		t.Errorf("a request in the next turn left the state %q, want %q", got, StateWaitingForApproval)
	}
}

func TestStoppingWhileStartingWinsOverALateStart(t *testing.T) {
	h := newHarness(t)
	ctx := h.s.Context()

	done := make(chan error, 1)
	go func() { done <- h.s.Stop() }()
	<-h.agent.stopCalls
	select {
	case <-ctx.Done():
	default:
		t.Error("the session's context is still live while stopping, want it cancelled")
	}
	h.s.Ready("acp-1", "0.114.0")
	h.s.Fail("Claude Code did not start in time")
	h.releaseStop()
	if err := <-done; err != nil {
		t.Fatalf("Stop returned %v, want no error", err)
	}
	h.s.Ready("acp-1", "0.114.0")
	h.s.Fail("too late")

	assertStates(t, h.sink, StateStarting, StateStopped)
	if got := h.s.State(); got != StateStopped {
		t.Errorf("state is %q, want %q", got, StateStopped)
	}
}

func TestStoppingWhileWaitingWithdrawsTheRequests(t *testing.T) {
	h := newHarness(t)
	h.working()
	_, results := h.askPermission("call_1")

	done := make(chan error, 1)
	go func() { done <- h.s.Stop() }()
	<-h.agent.stopCalls
	if r := waitResult(t, results); !r.cancelled {
		t.Errorf("the waiting request was resolved with %+v, want cancelled", r)
	}
	h.releaseStop()
	if err := <-done; err != nil {
		t.Fatalf("Stop returned %v, want no error", err)
	}
	h.finishIgnoredTurn(TurnOutcome{Reason: "finished"})

	kinds := h.sink.kinds()
	if !slices.Contains(kinds, KindPermissionWithdrawn) {
		t.Errorf("event kinds are %q, want a permission_withdrawn", kinds)
	}
	if slices.Contains(kinds, KindTurnEnd) {
		t.Errorf("event kinds are %q, want no turn_end after stopping", kinds)
	}
	assertStates(t, h.sink, StateStarting, StateReady, StateWorking, StateWaitingForApproval, StateStopped)
	if got := len(h.s.Approvals()); got != 0 {
		t.Errorf("%d approvals wait after stopping, want none", got)
	}
}

func TestConcurrentStopsStopOnce(t *testing.T) {
	h := newHarness(t)
	h.ready()

	first := make(chan error, 1)
	go func() { first <- h.s.Stop() }()
	<-h.agent.stopCalls
	second := make(chan error, 1)
	go func() { second <- h.s.Stop() }()

	select {
	case err := <-second:
		t.Fatalf("the second Stop returned %v while the first was still stopping, want it to wait", err)
	case <-time.After(50 * time.Millisecond):
	}
	h.releaseStop()
	if err := <-first; err != nil {
		t.Errorf("the first Stop returned %v, want no error", err)
	}
	select {
	case err := <-second:
		assertCode(t, err, CodeWrongState, "stopped")
	case <-time.After(waitLimit):
		t.Fatal("the second Stop never returned")
	}
	assertStates(t, h.sink, StateStarting, StateReady, StateStopped)
	if got := len(h.agent.stopCalls); got != 0 {
		t.Errorf("the adapter was stopped %d more times, want once in all", got)
	}
}

func TestATransportErrorAfterAnUnexpectedExitEndsNothing(t *testing.T) {
	h := newHarness(t)
	h.working()
	_, results := h.askPermission("call_1")

	h.s.Exited("Claude Code stopped unexpectedly with exit code 3")
	if r := waitResult(t, results); !r.cancelled {
		t.Errorf("the waiting request was resolved with %+v, want cancelled", r)
	}
	h.finishIgnoredTurn(TurnOutcome{Lost: true})

	assertStates(t, h.sink, StateStarting, StateReady, StateWorking, StateWaitingForApproval, StateFailed)
	events := h.sink.all()
	if slices.Contains(h.sink.kinds(), KindTurnEnd) {
		t.Errorf("events are %+v, want no turn_end after the adapter exited", events)
	}
	var failed Event
	for _, e := range events {
		if e.State == StateFailed {
			failed = e
		}
	}
	if failed.Message != "Claude Code stopped unexpectedly with exit code 3" {
		t.Errorf("the failed state says %q, want the exit message", failed.Message)
	}
	if !slices.Contains(h.sink.kinds(), KindPermissionWithdrawn) {
		t.Errorf("event kinds are %q, want a permission_withdrawn", h.sink.kinds())
	}
}

func TestATransportErrorWhileStoppingEndsNothing(t *testing.T) {
	h := newHarness(t)
	h.working()

	done := make(chan error, 1)
	go func() { done <- h.s.Stop() }()
	<-h.agent.stopCalls
	h.finishTurn(TurnOutcome{Lost: true})
	h.releaseStop()
	if err := <-done; err != nil {
		t.Fatalf("Stop returned %v, want no error", err)
	}

	if slices.Contains(h.sink.kinds(), KindTurnEnd) {
		t.Errorf("event kinds are %q, want no turn_end", h.sink.kinds())
	}
	assertStates(t, h.sink, StateStarting, StateReady, StateWorking, StateStopped)
}

func TestALostTurnOnALiveSessionEndsNothing(t *testing.T) {
	h := newHarness(t)
	h.working()
	h.finishTurn(TurnOutcome{Lost: true})

	if slices.Contains(h.sink.kinds(), KindTurnEnd) {
		t.Errorf("event kinds are %q, want no turn_end for a lost turn", h.sink.kinds())
	}
	if got := h.s.State(); got != StateWorking {
		t.Errorf("state is %q, want it left %q for the exit watcher", got, StateWorking)
	}
}

func TestFinalStatesStayFinal(t *testing.T) {
	h := newHarness(t)
	h.ready()
	h.s.Fail("Claude Code stopped unexpectedly")
	h.s.Fail("again")
	h.s.Exited("and again")
	h.s.Ready("acp-2", "1.0.0")

	assertStates(t, h.sink, StateStarting, StateReady, StateFailed)
}

type requestCase struct {
	name string
	do   func(s *Session) error
}

var requests = []requestCase{
	{"prompt", func(s *Session) error { return s.Prompt("hi") }},
	{"cancel", func(s *Session) error { return s.Cancel() }},
}

func TestRequestsInEachState(t *testing.T) {
	setups := map[State]func(h *harness){
		StateStarting: func(*harness) {},
		StateReady:    func(h *harness) { h.ready() },
		StateWorking:  func(h *harness) { h.working() },
		StateWaitingForApproval: func(h *harness) {
			h.working()
			h.askPermission("call_1")
		},
		StateFailed: func(h *harness) { h.s.Fail("broken") },
		StateStopped: func(h *harness) {
			h.releaseStop()
			if err := h.s.Stop(); err != nil {
				h.t.Fatalf("Stop returned %v, want no error", err)
			}
		},
	}
	allowed := map[string][]State{
		"prompt": {StateReady},
		"cancel": {StateWorking, StateWaitingForApproval},
	}
	for state, setup := range setups {
		for _, req := range requests {
			t.Run(req.name+" while "+string(state), func(t *testing.T) {
				h := newHarness(t)
				setup(h)
				err := req.do(h.s)
				if slices.Contains(allowed[req.name], state) {
					if err != nil {
						t.Errorf("returned %v, want no error", err)
					}
					return
				}
				assertCode(t, err, CodeWrongState, string(state))
			})
		}
		t.Run("stop while "+string(state), func(t *testing.T) {
			h := newHarness(t)
			setup(h)
			h.releaseStop()
			err := h.s.Stop()
			if state == StateStopped || state == StateFailed {
				assertCode(t, err, CodeWrongState, string(state))
				return
			}
			if err != nil {
				t.Errorf("returned %v, want no error", err)
			}
		})
	}
}

func TestRequestsWhileStoppingAreRefusedNamingTheState(t *testing.T) {
	h := newHarness(t)
	h.working()

	done := make(chan error, 1)
	go func() { done <- h.s.Stop() }()
	<-h.agent.stopCalls

	assertCode(t, h.s.Prompt("hi"), CodeWrongState, string(StateWorking))
	assertCode(t, h.s.Cancel(), CodeWrongState, string(StateWorking))
	if option, cancelled := h.s.RequestPermission(context.Background(), PermissionInput{
		ToolCall: "call_1", Title: "t", Options: []Option{{ID: "a", Name: "A", Kind: "allow_once"}},
	}); !cancelled || option != "" {
		t.Errorf("a request while stopping was resolved with %q, %v, want cancelled", option, cancelled)
	}
	h.releaseStop()
	if err := <-done; err != nil {
		t.Fatalf("Stop returned %v, want no error", err)
	}
	if got := len(h.s.Approvals()); got != 0 {
		t.Errorf("%d approvals wait, want none", got)
	}
}

func TestTheAdapterIsToldToCancelBeforeWaitingRequestsAreCancelled(t *testing.T) {
	h := newHarness(t)
	h.working()
	request, result := h.askPermission("call_1")
	inGap, release := make(chan struct{}), make(chan struct{})
	h.s.deps.Cancel = func() {
		close(inGap)
		<-release
	}
	cancelled := make(chan error, 1)
	go func() { cancelled <- h.s.Cancel() }()

	select {
	case <-inGap:
	case <-time.After(waitLimit):
		t.Fatal("the adapter was never told to cancel")
	}
	if got := h.s.Approvals(); len(got) != 1 || got[0].Request != request {
		t.Errorf("while the adapter is told to cancel the waiting requests are %+v, want %s still listed", got, request)
	}
	for _, e := range h.sink.all() {
		if e.Kind == KindPermissionCancelled {
			t.Errorf("the request was cancelled before the adapter was told to cancel: %+v", e)
		}
	}
	assertCode(t, h.s.Answer(request, "allow"), CodeRequestDone, request)
	close(release)

	if r := waitResult(t, result); !r.cancelled {
		t.Errorf("the waiting request was resolved with %+v, want cancelled", r)
	}
	if err := <-cancelled; err != nil {
		t.Errorf("Cancel returned %v, want no error", err)
	}
	h.finishTurn(TurnOutcome{Reason: ReasonCancelled})
}

func TestAFailedTranscriptWriteFailsTheSessionAndStopsTheAdapter(t *testing.T) {
	h := newHarness(t)
	h.working()
	request, result := h.askPermission("call_1")
	h.sink.failWith(errors.New("no space left on device"))

	h.s.Report(Event{Kind: KindReply, Text: "never written"})

	select {
	case <-h.agent.stopCalls:
	case <-time.After(waitLimit):
		t.Fatal("the adapter was never stopped")
	}
	if r := waitResult(t, result); !r.cancelled {
		t.Errorf("the waiting request was resolved with %+v, want withdrawn", r)
	}
	if got := h.s.State(); got != StateFailed {
		t.Errorf("state is %q, want %q", got, StateFailed)
	}
	events := h.sink.all()
	var withdrawn bool
	for _, e := range events {
		if e.Text == "never written" {
			t.Errorf("the event that couldn't be written was sent: %+v", e)
		}
		if e.Kind == KindPermissionWithdrawn && e.Request == request {
			withdrawn = true
		}
	}
	if !withdrawn {
		t.Errorf("no permission_withdrawn for %s among %v", request, h.sink.kinds())
	}
	last := events[len(events)-1]
	if last.Kind != KindState || last.State != StateFailed || !strings.Contains(last.Message, "transcript couldn't be written") || !strings.Contains(last.Message, "no space left on device") {
		t.Errorf("the last event is %+v, want failed saying the transcript couldn't be written, and why", last)
	}
	assertCode(t, h.s.Prompt("again"), CodeWrongState, "failed")
}

func assertStaysFailed(t *testing.T, h *harness) {
	t.Helper()
	select {
	case <-h.agent.stopCalls:
	case <-time.After(waitLimit):
		t.Fatal("the adapter was never stopped")
	}
	if got := h.s.State(); got != StateFailed {
		t.Errorf("state is %q, want %q", got, StateFailed)
	}
	states := h.sink.states()
	if last := states[len(states)-1]; last != StateFailed {
		t.Errorf("the states sent are %v, want them to end with failed", states)
	}
}

func TestAFailedTranscriptWriteOfAPromptLeavesTheSessionFailed(t *testing.T) {
	h := newHarness(t)
	h.ready()
	h.sink.failWith(errors.New("no space left on device"))

	assertCode(t, h.s.Prompt("go"), CodeWrongState, "failed")

	assertStaysFailed(t, h)
	select {
	case text := <-h.agent.prompts:
		t.Errorf("the adapter was sent the prompt %q after the session failed, want nothing", text)
	case <-time.After(100 * time.Millisecond):
	}
}

func TestAFailedTranscriptWriteAtTheEndOfATurnLeavesTheSessionFailed(t *testing.T) {
	h := newHarness(t)
	h.working()
	h.sink.failWith(errors.New("no space left on device"))

	h.agent.outcomes <- TurnOutcome{Reason: "finished"}
	h.waitFor(func() bool { return slices.Contains(h.sink.states(), StateFailed) }, "the session to fail")
	h.settle()

	assertStaysFailed(t, h)
}

func TestACancelWhoseTurnHasEndedLeavesTheNextTurnAlone(t *testing.T) {
	agent := newFakeAgent()
	deps := agent.deps()
	var later func()
	deps.Cancel = func() { later() }
	h := &harness{t: t, sink: &recordingSink{}, agent: agent}
	h.s = newSession("s-1", "/work/project", h.sink, deps)
	t.Cleanup(h.releaseStop)
	t.Cleanup(func() { close(agent.quit) })
	h.working()

	var request string
	var result <-chan permissionResult
	later = func() {
		h.finishTurn(TurnOutcome{Reason: ReasonCancelled})
		if err := h.s.Prompt("again"); err != nil {
			t.Errorf("the next Prompt returned %v, want no error", err)
		}
		h.waitPrompt()
		request, result = h.askPermission("call_2")
	}

	if err := h.s.Cancel(); err != nil {
		t.Fatalf("Cancel returned %v, want no error", err)
	}

	if got := h.s.Approvals(); len(got) != 1 || got[0].Request != request {
		t.Errorf("the waiting requests are %+v, want the next turn's %s", got, request)
	}
	select {
	case r := <-result:
		t.Errorf("the next turn's request was resolved with %+v, want it still waiting", r)
	case <-time.After(100 * time.Millisecond):
	}
	if got := h.s.State(); got != StateWaitingForApproval {
		t.Errorf("state is %q, want %q", got, StateWaitingForApproval)
	}
}

func isKind(kind string) func(Event) bool {
	return func(e Event) bool { return e.Kind == kind }
}

func assertNothingAfterFailed(t *testing.T, events []Event) {
	t.Helper()
	i := slices.IndexFunc(events, func(e Event) bool { return e.Kind == KindState && e.State == StateFailed })
	if i < 0 {
		t.Fatalf("the events sent are %v, want a failed state among them", events)
	}
	if after := events[i+1:]; len(after) > 0 {
		t.Errorf("the session sent %+v after it failed, want nothing", after)
	}
}

func assertResolvedOnce(t *testing.T, events []Event, requests ...string) {
	t.Helper()
	for _, request := range requests {
		var kinds []string
		for _, e := range events {
			if e.Request == request && e.Kind != KindPermissionRequest {
				kinds = append(kinds, e.Kind)
			}
		}
		if len(kinds) > 1 {
			t.Errorf("the request %s was resolved as %v, want it resolved once", request, kinds)
		}
	}
}

func within(t *testing.T, what string, f func()) {
	t.Helper()
	done := make(chan struct{})
	go func() {
		defer close(done)
		f()
	}()
	select {
	case <-done:
	case <-time.After(waitLimit):
		t.Fatalf("%s never returned", what)
	}
}

func TestAFailedTranscriptWriteWhileCancellingResolvesEachRequestOnce(t *testing.T) {
	h := newHarness(t)
	h.working()
	first, _ := h.askPermission("call_1")
	second, _ := h.askPermission("call_2")
	go func() {
		for range h.agent.cancels {
		}
	}()
	h.sink.failOn(isKind(KindPermissionCancelled), errors.New("no space left on device"))

	within(t, "Cancel", func() { _ = h.s.Cancel() })

	events := h.sink.all()
	assertNothingAfterFailed(t, events)
	assertResolvedOnce(t, events, first, second)
	if got := h.s.Approvals(); len(got) != 0 {
		t.Errorf("the waiting requests are %+v, want none", got)
	}
}

func TestAFailedTranscriptWriteWhileFailingResolvesEachRequestOnce(t *testing.T) {
	h := newHarness(t)
	h.working()
	first, _ := h.askPermission("call_1")
	second, _ := h.askPermission("call_2")
	h.sink.failOn(isKind(KindPermissionWithdrawn), errors.New("no space left on device"))

	within(t, "Fail", func() { h.s.Fail("Claude Code stopped unexpectedly with exit code 3.") })

	events := h.sink.all()
	assertNothingAfterFailed(t, events)
	assertResolvedOnce(t, events, first, second)
	if got := h.s.Approvals(); len(got) != 0 {
		t.Errorf("the waiting requests are %+v, want none", got)
	}
}

func TestAPermissionRequestThatCantBeWrittenIsCancelled(t *testing.T) {
	h := newHarness(t)
	h.working()
	h.sink.failOn(isKind(KindPermissionRequest), errors.New("no space left on device"))

	var cancelled bool
	within(t, "RequestPermission", func() {
		_, cancelled = h.s.RequestPermission(context.Background(), PermissionInput{
			ToolCall: "call_1",
			Title:    "Run call_1",
			Options:  []Option{{ID: "allow", Name: "Allow once", Kind: "allow_once"}},
		})
	})

	if !cancelled {
		t.Error("RequestPermission answered an option, want cancelled")
	}
	if got := h.s.Approvals(); len(got) != 0 {
		t.Errorf("the waiting requests are %+v, want none", got)
	}
	assertStaysFailed(t, h)
	assertNothingAfterFailed(t, h.sink.all())
}

func TestAPromptWhoseWorkingStateCantBeWrittenIsNotSent(t *testing.T) {
	h := newHarness(t)
	h.ready()
	h.sink.failOn(func(e Event) bool { return e.Kind == KindState && e.State == StateWorking }, errors.New("input/output error"))

	assertCode(t, h.s.Prompt("go"), CodeWrongState, "failed")

	assertStaysFailed(t, h)
	select {
	case text := <-h.agent.prompts:
		t.Errorf("the adapter was sent the prompt %q after the session failed, want nothing", text)
	case <-time.After(100 * time.Millisecond):
	}
}

func TestACancelFromAnEarlierTurnLeavesTheNextTurnsCancelToIt(t *testing.T) {
	agent := newFakeAgent()
	deps := agent.deps()
	calls := 0
	var later func()
	secondSent := make(chan struct{})
	release := make(chan struct{})
	deps.Cancel = func() {
		calls++
		if calls == 1 {
			later()
			return
		}
		close(secondSent)
		<-release
	}
	h := &harness{t: t, sink: &recordingSink{}, agent: agent}
	h.s = newSession("s-1", "/work/project", h.sink, deps)
	t.Cleanup(h.releaseStop)
	t.Cleanup(func() { close(agent.quit) })
	h.working()

	secondDone := make(chan struct{})
	later = func() {
		h.finishTurn(TurnOutcome{Reason: ReasonCancelled})
		if err := h.s.Prompt("again"); err != nil {
			t.Errorf("the next Prompt returned %v, want no error", err)
		}
		h.waitPrompt()
		h.askPermission("call_2")
		go func() {
			defer close(secondDone)
			_ = h.s.Cancel()
		}()
		<-secondSent
	}

	if err := h.s.Cancel(); err != nil {
		t.Fatalf("Cancel returned %v, want no error", err)
	}

	if got := h.s.Approvals(); len(got) != 1 {
		t.Errorf("before the next turn's cancel reached the adapter, the waiting requests are %+v, want the next turn's one", got)
	}
	close(release)
	<-secondDone
	if got := h.s.Approvals(); len(got) != 0 {
		t.Errorf("after the next turn's cancel, the waiting requests are %+v, want none", got)
	}
}

func TestAFailedWriteWhileFailingKeepsTheFailuresOwnMessage(t *testing.T) {
	h := newHarness(t)
	h.working()
	h.askPermission("call_1")
	h.sink.failOn(isKind(KindPermissionWithdrawn), errors.New("no space left on device"))

	h.s.Fail("Claude Code stopped unexpectedly with exit code 3.")

	events := h.sink.all()
	last := events[len(events)-1]
	if last.Kind != KindState || last.State != StateFailed || last.Message != "Claude Code stopped unexpectedly with exit code 3." {
		t.Errorf("the last event is %+v, want failed saying Claude Code stopped unexpectedly with exit code 3.", last)
	}
}

type breakingFile struct {
	countingFile
	breakWrite, breakSync bool
}

func (b *breakingFile) Write(p []byte) (int, error) {
	if b.breakWrite {
		return 0, errors.New("no space left on device")
	}
	return b.countingFile.Write(p)
}

func (b *breakingFile) Sync() error {
	if b.breakSync {
		return errors.New("input/output error")
	}
	return b.countingFile.Sync()
}

func TestAFinalStateThatCantBeWrittenStillReachesClients(t *testing.T) {
	for _, tt := range []struct {
		name  string
		write bool
		state State
	}{
		{"failed, write", true, StateFailed},
		{"failed, sync", false, StateFailed},
		{"stopped, write", true, StateStopped},
		{"stopped, sync", false, StateStopped},
	} {
		t.Run(tt.name, func(t *testing.T) {
			tr, _ := newTranscript(t)
			file := &breakingFile{}
			tr.file = file
			l := NewEventLog("s-1", tr, fixedClock)
			agent := newFakeAgent()
			close(agent.stopResume)
			t.Cleanup(func() { close(agent.quit) })
			go func() {
				for range agent.stopCalls {
				}
			}()
			s := newSession("s-1", "/work/project", l, agent.deps())
			s.Ready("acp-1", "0.114.0")
			o := NewOutbox()
			t.Cleanup(o.Close)
			l.Subscribe(o, 0, nil)
			file.breakWrite, file.breakSync = tt.write, !tt.write

			if tt.state == StateFailed {
				s.Fail("Claude Code stopped unexpectedly with exit code 3.")
			} else if err := s.Stop(); err != nil {
				t.Fatalf("Stop returned %v, want no error", err)
			}

			for {
				ctx, cancel := context.WithTimeout(context.Background(), time.Second)
				frame, err := o.Next(ctx)
				cancel()
				if err != nil {
					t.Fatalf("no state event %q reached the client: %v", tt.state, err)
				}
				if strings.Contains(string(frame), `"state":"`+string(tt.state)+`"`) {
					return
				}
			}
		})
	}
}
