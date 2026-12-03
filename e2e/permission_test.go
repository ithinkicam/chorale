package e2e

import (
	"strings"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/fakeagent"
	"github.com/ithinkicam/chorale/internal/service"
)

const askStep = `{"permission": {"tool_call": "call_1", "title": "go test ./...", "kind": "execute", "options": [
	{"id": "allow", "name": "Allow once", "kind": "allow_once"},
	{"id": "reject", "name": "Reject", "kind": "reject_once"}
]}}`

const askScript = `{"prompts": [{"steps": [` + askStep + `]}]}`

func waitingSession(t *testing.T, script string) (*serviceEnv, *api.Client, string, service.Event) {
	t.Helper()
	env, c, id := readySession(t, script)
	mustPrompt(t, c, id, "go")
	request := waitForKind(t, c, service.KindPermissionRequest)
	waitForState(t, c, service.StateWaitingForApproval)
	return env, c, id, request
}

func approvals(t *testing.T, c *api.Client) []service.Approval {
	t.Helper()
	var result struct {
		Approvals []service.Approval `json:"approvals"`
	}
	if err := c.Call(ctxFor(t), "approvals.list", nil, &result); err != nil {
		t.Fatalf("approvals.list returned %v", err)
	}
	return result.Approvals
}

func answerRequest(t *testing.T, c *api.Client, request, option string) error {
	t.Helper()
	return c.Call(ctxFor(t), "approvals.answer", map[string]string{"request": request, "option": option}, nil)
}

func agentAnswers(t *testing.T, env *serviceEnv) []fakeagent.Message {
	t.Helper()
	return readRecord(t, env).Responses()
}

func waitForAgentAnswers(t *testing.T, env *serviceEnv, n int) []fakeagent.Message {
	t.Helper()
	deadline := time.Now().Add(serviceWait)
	for {
		got := agentAnswers(t, env)
		if len(got) >= n {
			return got
		}
		if time.Now().After(deadline) {
			t.Fatalf("the fake agent has %d answers, want %d", len(got), n)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestAPermissionRequestWaitsAndIsAnswered(t *testing.T) {
	env, c, id := readySession(t, askScript)
	mustPrompt(t, c, id, "go")

	request := waitForKind(t, c, service.KindPermissionRequest)
	if request.Title != "go test ./..." || len(request.Options) != 2 || request.Options[0].Name != "Allow once" || request.Options[1].Name != "Reject" {
		t.Errorf("the permission request is %+v, want go test ./... with Allow once and Reject", request)
	}
	if next := nextEvent(t, c); next.Kind != service.KindState || next.State != service.StateWaitingForApproval {
		t.Errorf("after the request came %+v, want the state waiting for approval", next)
	}

	time.Sleep(3 * time.Second)
	if got := approvals(t, c); len(got) != 1 || got[0].Request != request.Request {
		t.Errorf("after 3 seconds approvals.list holds %+v, want the request", got)
	}
	if got := agentAnswers(t, env); len(got) != 0 {
		t.Errorf("after 3 seconds the fake agent has the answers %+v, want none", got)
	}

	if err := answerRequest(t, c, request.Request, "allow"); err != nil {
		t.Fatalf("approvals.answer returned %v, want {}", err)
	}
	answers := waitForAgentAnswers(t, env, 1)
	if !strings.Contains(string(answers[0].Result), `"optionId":"allow"`) {
		t.Errorf("the fake agent received %s, want the option allow", answers[0].Result)
	}
	answered := nextEvent(t, c)
	if answered.Kind != service.KindPermissionAnswered || answered.Request != request.Request || answered.Option != "allow" {
		t.Errorf("after answering came %+v, want an answer event for %s with allow", answered, request.Request)
	}
	if next := nextEvent(t, c); next.Kind != service.KindState || next.State != service.StateWorking {
		t.Errorf("after the answer event came %+v, want the state working", next)
	}
	if got := approvals(t, c); len(got) != 0 {
		t.Errorf("approvals.list holds %+v, want nothing", got)
	}
}

func TestAnUnknownRequest(t *testing.T) {
	_, c, id := readySession(t, `{}`)

	err := answerRequest(t, c, id+"-r9", "allow")
	assertRemoteError(t, err, service.CodeNoRequest, "No permission request has the identifier "+id+"-r9")
}

func TestUnknownPermissionRequestErrorCode(t *testing.T) {
	_, c, _ := readySession(t, `{}`)

	assertRemoteError(t, answerRequest(t, c, "s-unknown-r1", "allow"), -32004, "")
}

func TestAnOptionTheRequestDoesNotHave(t *testing.T) {
	env, c, _, request := waitingSession(t, askScript)

	err := answerRequest(t, c, request.Request, "maybe")
	assertRemoteError(t, err, service.CodeNoOption, "has no option maybe")
	if got := approvals(t, c); len(got) != 1 {
		t.Errorf("approvals.list holds %+v, want the request still waiting", got)
	}
	time.Sleep(200 * time.Millisecond)
	if got := agentAnswers(t, env); len(got) != 0 {
		t.Errorf("the fake agent has the answers %+v, want none", got)
	}
}

func TestUnknownPermissionOptionErrorCode(t *testing.T) {
	_, c, _, request := waitingSession(t, askScript)

	assertRemoteError(t, answerRequest(t, c, request.Request, "maybe"), -32005, "")
}

func TestARequestAnsweredTwice(t *testing.T) {
	env, c, _, request := waitingSession(t, askScript)
	if err := answerRequest(t, c, request.Request, "allow"); err != nil {
		t.Fatalf("the first answer returned %v, want {}", err)
	}

	err := answerRequest(t, c, request.Request, "reject")
	assertRemoteError(t, err, service.CodeRequestDone, "already answered")
	waitForAgentAnswers(t, env, 1)
	time.Sleep(200 * time.Millisecond)
	if got := agentAnswers(t, env); len(got) != 1 {
		t.Errorf("the fake agent received %d answers, want exactly 1", len(got))
	}
}

func TestTwoClientsSeeTheSameAnswer(t *testing.T) {
	env, first, id, request := waitingSession(t, askScript)
	second := env.Connect(t)
	subscribe(t, second, id, 0)
	if got := waitForKind(t, second, service.KindPermissionRequest); got.Request != request.Request {
		t.Fatalf("the second client sees the request %s, want %s", got.Request, request.Request)
	}

	if err := answerRequest(t, first, request.Request, "allow"); err != nil {
		t.Fatalf("the first client's answer returned %v, want {}", err)
	}
	a := waitForKind(t, first, service.KindPermissionAnswered)
	b := waitForKind(t, second, service.KindPermissionAnswered)
	if a.Seq != b.Seq || a.Request != b.Request || a.Option != b.Option || a.Request != request.Request {
		t.Errorf("the clients saw %+v and %+v, want the same answer event", a, b)
	}
	assertRemoteError(t, answerRequest(t, second, request.Request, "reject"), -32006, "")
}

func cancel(t *testing.T, c *api.Client, session string) error {
	t.Helper()
	return c.Call(ctxFor(t), "session.cancel", map[string]string{"session": session}, nil)
}

func TestCancellingATurnWithARequestWaiting(t *testing.T) {
	env, c, id, request := waitingSession(t, askScript)

	if err := cancel(t, c, id); err != nil {
		t.Fatalf("session.cancel returned %v, want {}", err)
	}

	events := eventsUntilReady(t, c)
	assertEvents(t, events, "permission_cancelled ", "turn_end cancelled ", "state ready")
	if len(events) > 0 && events[0].Request != request.Request {
		t.Errorf("the cancelled event names %s, want %s", events[0].Request, request.Request)
	}
	rec := readRecord(t, env)
	if got := rec.Received("session/cancel"); len(got) != 1 {
		t.Errorf("the fake agent received %d session/cancel, want 1", len(got))
	}
	answers := rec.Responses()
	if len(answers) != 1 || !strings.Contains(string(answers[0].Result), `"cancelled"`) {
		t.Errorf("the fake agent received the answers %+v, want the cancelled outcome", answers)
	}
	if got := approvals(t, c); len(got) != 0 {
		t.Errorf("approvals.list holds %+v, want nothing", got)
	}
}

func TestARequestThatArrivesAfterCancelling(t *testing.T) {
	env, c, id := readySession(t, `{"prompts": [{"steps": [{"reply": "a"}, {"pause": "5s"}], "on_cancel": [`+askStep+`]}]}`)
	mustPrompt(t, c, id, "go")
	waitForKind(t, c, service.KindReply)

	if err := cancel(t, c, id); err != nil {
		t.Fatalf("session.cancel returned %v, want {}", err)
	}

	end := waitForKind(t, c, service.KindTurnEnd)
	if end.Reason != "cancelled" {
		t.Errorf("the turn ended %q, want cancelled", end.Reason)
	}
	answers := waitForAgentAnswers(t, env, 1)
	if len(answers) != 1 || !strings.Contains(string(answers[0].Result), `"cancelled"`) {
		t.Errorf("the fake agent received the answers %+v, want the cancelled outcome", answers)
	}
}

func TestCancellingAReadySessionIsRefused(t *testing.T) {
	env, c, id := readySession(t, `{}`)

	assertRemoteError(t, cancel(t, c, id), service.CodeWrongState, "ready")
	if got := readRecord(t, env).Received("session/cancel"); len(got) != 0 {
		t.Errorf("the fake agent received %d session/cancel, want none", len(got))
	}
}

func TestACommandClaudeRunsCantAnswerAPermissionRequest(t *testing.T) {
	env, c, _, request := waitingSession(t, `{"prompts": [{"steps": [
		{"child_answering": {"socket": "{{socket}}", "option": "allow"}},
		`+askStep+`
	]}]}`)

	deadline := time.Now().Add(serviceWait)
	var rec *fakeagent.Record
	for {
		rec = readRecord(t, env)
		if len(rec.Answers) > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the child never reported how its answer went")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if got := rec.Answers[0]; got.Outcome != "closed" {
		t.Errorf("the child's answer ended %+v, want its connection closed", got)
	}
	if got := approvals(t, c); len(got) != 1 || got[0].Request != request.Request {
		t.Errorf("approvals.list holds %+v, want the request still waiting", got)
	}
	if got := rec.Responses(); len(got) != 0 {
		t.Errorf("the fake agent has the answers %+v, want none", got)
	}
}

func TestABackgroundJobClaudeLeavesBehindCantAnswerAPermissionRequest(t *testing.T) {
	env, c, _, request := waitingSession(t, `{"prompts": [{"steps": [
		{"child_answering": {"socket": "{{socket}}", "option": "allow", "detached": true}},
		`+askStep+`
	]}]}`)

	deadline := time.Now().Add(serviceWait)
	var rec *fakeagent.Record
	for {
		rec = readRecord(t, env)
		if len(rec.Answers) > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the detached child never reported how its answer went")
		}
		time.Sleep(10 * time.Millisecond)
	}
	got := rec.Answers[0]
	if got.Parent == rec.PID || got.Group != rec.PID {
		t.Errorf("the child ran with the parent %d in the group %d, want it outside the agent %d's tree and inside its group", got.Parent, got.Group, rec.PID)
	}
	if got.Outcome != "closed" {
		t.Errorf("the child's answer ended %+v, want its connection closed", got)
	}
	if got := approvals(t, c); len(got) != 1 || got[0].Request != request.Request {
		t.Errorf("approvals.list holds %+v, want the request still waiting", got)
	}
	if got := rec.Responses(); len(got) != 0 {
		t.Errorf("the fake agent has the answers %+v, want none", got)
	}
}
