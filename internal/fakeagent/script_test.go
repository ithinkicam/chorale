package fakeagent_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/fakeagent"
)

func TestEveryStepParses(t *testing.T) {
	tests := []struct {
		name string
		step string
		want fakeagent.Step
	}{
		{
			name: "reply",
			step: `{"reply": "Hello"}`,
			want: fakeagent.Step{Kind: fakeagent.StepReply, Text: "Hello"},
		},
		{
			name: "thought",
			step: `{"thought": "Checking the tests"}`,
			want: fakeagent.Step{Kind: fakeagent.StepThought, Text: "Checking the tests"},
		},
		{
			name: "tool call",
			step: `{"tool_call": {"id": "call_1", "title": "Read go.mod", "kind": "read", "status": "pending"}}`,
			want: fakeagent.Step{Kind: fakeagent.StepToolCall, ToolCall: &fakeagent.ToolCall{
				ID: "call_1", Title: "Read go.mod", Kind: "read", Status: "pending",
			}},
		},
		{
			name: "tool call without a kind",
			step: `{"tool_call": {"id": "call_1", "title": "Something"}}`,
			want: fakeagent.Step{Kind: fakeagent.StepToolCall, ToolCall: &fakeagent.ToolCall{
				ID: "call_1", Title: "Something",
			}},
		},
		{
			name: "tool update with only a status",
			step: `{"tool_update": {"id": "call_1", "status": "completed"}}`,
			want: fakeagent.Step{Kind: fakeagent.StepToolUpdate, ToolCall: &fakeagent.ToolCall{
				ID: "call_1", Status: "completed",
			}},
		},
		{
			name: "plan",
			step: `{"plan": [{"content": "Write the test", "priority": "high", "status": "in_progress"}, {"content": "Make it pass", "priority": "medium", "status": "pending"}]}`,
			want: fakeagent.Step{Kind: fakeagent.StepPlan, Plan: []fakeagent.PlanEntry{
				{Content: "Write the test", Priority: "high", Status: "in_progress"},
				{Content: "Make it pass", Priority: "medium", Status: "pending"},
			}},
		},
		{
			name: "permission",
			step: `{"permission": {"tool_call": "call_1", "title": "go test ./...", "kind": "execute", "options": [{"id": "allow", "name": "Allow once", "kind": "allow_once"}, {"id": "reject", "name": "Reject", "kind": "reject_once"}]}}`,
			want: fakeagent.Step{Kind: fakeagent.StepPermission, Permission: &fakeagent.Permission{
				ToolCall: "call_1", Title: "go test ./...", Kind: "execute",
				Options: []fakeagent.Option{
					{ID: "allow", Name: "Allow once", Kind: "allow_once"},
					{ID: "reject", Name: "Reject", Kind: "reject_once"},
				},
			}},
		},
		{
			name: "error",
			step: `{"error": {"message": "Usage limit reached"}}`,
			want: fakeagent.Step{Kind: fakeagent.StepError, Error: &fakeagent.Error{Message: "Usage limit reached"}},
		},
		{
			name: "error with a code",
			step: `{"error": {"code": -32000, "message": "Authentication required"}}`,
			want: fakeagent.Step{Kind: fakeagent.StepError, Error: &fakeagent.Error{Code: -32000, Message: "Authentication required"}},
		},
		{
			name: "child ignoring SIGTERM",
			step: `{"child_ignoring_term": {}}`,
			want: fakeagent.Step{Kind: fakeagent.StepChildIgnoringTerm},
		},
		{
			name: "child answering",
			step: `{"child_answering": {"socket": "/tmp/ch-1/serve.sock", "option": "allow"}}`,
			want: fakeagent.Step{Kind: fakeagent.StepChildAnswering, Answer: &fakeagent.Answer{
				Socket: "/tmp/ch-1/serve.sock", Option: "allow",
			}},
		},
		{
			name: "standard error",
			step: `{"stderr": "adapter going down"}`,
			want: fakeagent.Step{Kind: fakeagent.StepStderr, Text: "adapter going down"},
		},
		{
			name: "pause",
			step: `{"pause": "250ms"}`,
			want: fakeagent.Step{Kind: fakeagent.StepPause, Pause: 250 * time.Millisecond},
		},
		{
			name: "exit",
			step: `{"exit": 3}`,
			want: fakeagent.Step{Kind: fakeagent.StepExit, ExitCode: 3},
		},
		{
			name: "stop",
			step: `{"stop": "max_turn_requests"}`,
			want: fakeagent.Step{Kind: fakeagent.StepStop, StopReason: "max_turn_requests"},
		},
		{
			name: "ignore",
			step: `{"ignore": {}}`,
			want: fakeagent.Step{Kind: fakeagent.StepIgnore},
		},
		{
			name: "close output",
			step: `{"close_output": {}}`,
			want: fakeagent.Step{Kind: fakeagent.StepCloseOutput},
		},
		{
			name: "raw update",
			step: `{"update": {"sessionUpdate": "available_commands_update", "availableCommands": []}}`,
			want: fakeagent.Step{Kind: fakeagent.StepUpdate, Update: []byte(`{"sessionUpdate": "available_commands_update", "availableCommands": []}`)},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			script, err := fakeagent.ParseScript([]byte(`{"record": "/tmp/r", "prompts": [{"steps": [` + tt.step + `]}]}`))
			if err != nil {
				t.Fatalf("ParseScript returned %v, want no error", err)
			}
			if got := len(script.Prompts); got != 1 {
				t.Fatalf("found %d prompts, want 1", got)
			}
			steps := script.Prompts[0].Steps
			if len(steps) != 1 {
				t.Fatalf("found %d steps, want 1", len(steps))
			}
			assertStep(t, steps[0], tt.want)
		})
	}
}

func TestScriptSections(t *testing.T) {
	script, err := fakeagent.ParseScript([]byte(`{
		"record": "/tmp/r",
		"session_id": "sess-7",
		"agent_info": {"name": "fake", "version": "1.2.3"},
		"initialize": [{"pause": "1s"}],
		"new_session": [{"child_ignoring_term": {}}],
		"set_mode": [{"error": {"message": "auto mode unavailable"}}],
		"prompts": [
			{"steps": [{"reply": "one"}], "on_cancel": [{"permission": {"tool_call": "c", "title": "t", "options": [{"id": "a", "name": "A", "kind": "allow_once"}]}}]},
			{"steps": [{"reply": "two"}]}
		]
	}`))
	if err != nil {
		t.Fatalf("ParseScript returned %v, want no error", err)
	}
	if script.Record != "/tmp/r" {
		t.Errorf("record is %q, want %q", script.Record, "/tmp/r")
	}
	if script.SessionID != "sess-7" {
		t.Errorf("session ID is %q, want %q", script.SessionID, "sess-7")
	}
	if script.AgentInfo == nil || script.AgentInfo.Name != "fake" || script.AgentInfo.Version != "1.2.3" {
		t.Errorf("agent info is %+v, want fake 1.2.3", script.AgentInfo)
	}
	if len(script.Initialize) != 1 || script.Initialize[0].Kind != fakeagent.StepPause {
		t.Errorf("initialize steps are %+v, want one pause", script.Initialize)
	}
	if len(script.NewSession) != 1 || script.NewSession[0].Kind != fakeagent.StepChildIgnoringTerm {
		t.Errorf("new_session steps are %+v, want one child_ignoring_term", script.NewSession)
	}
	if len(script.SetMode) != 1 || script.SetMode[0].Kind != fakeagent.StepError {
		t.Errorf("set_mode steps are %+v, want one error", script.SetMode)
	}
	if len(script.Prompts) != 2 {
		t.Fatalf("found %d prompts, want 2", len(script.Prompts))
	}
	if got := script.Prompts[0].OnCancel; len(got) != 1 || got[0].Kind != fakeagent.StepPermission {
		t.Errorf("first prompt's on_cancel steps are %+v, want one permission", got)
	}
}

func TestScriptDefaults(t *testing.T) {
	script, err := fakeagent.ParseScript([]byte(`{"record": "/tmp/r"}`))
	if err != nil {
		t.Fatalf("ParseScript returned %v, want no error", err)
	}
	if script.SessionID != fakeagent.DefaultSessionID {
		t.Errorf("session ID is %q, want %q", script.SessionID, fakeagent.DefaultSessionID)
	}
	if script.AgentInfo != nil {
		t.Errorf("agent info is %+v, want nil", script.AgentInfo)
	}
}

func TestScriptErrors(t *testing.T) {
	tests := []struct {
		name   string
		script string
		want   string
	}{
		{
			name:   "an unknown step",
			script: `{"record": "/tmp/r", "prompts": [{"steps": [{"dance": "now"}]}]}`,
			want:   `unknown step "dance"`,
		},
		{
			name:   "a step with two kinds",
			script: `{"record": "/tmp/r", "prompts": [{"steps": [{"reply": "a", "thought": "b"}]}]}`,
			want:   "exactly one",
		},
		{
			name:   "an empty step",
			script: `{"record": "/tmp/r", "prompts": [{"steps": [{}]}]}`,
			want:   "exactly one",
		},
		{
			name:   "an unknown field in a step",
			script: `{"record": "/tmp/r", "prompts": [{"steps": [{"tool_call": {"id": "c", "title": "t", "colour": "red"}}]}]}`,
			want:   "colour",
		},
		{
			name:   "an unknown top-level field",
			script: `{"record": "/tmp/r", "replies": []}`,
			want:   "replies",
		},
		{
			name:   "no record folder",
			script: `{"prompts": []}`,
			want:   "record",
		},
		{
			name:   "a relative record folder",
			script: `{"record": "r"}`,
			want:   "absolute",
		},
		{
			name:   "an unknown stop reason",
			script: `{"record": "/tmp/r", "prompts": [{"steps": [{"stop": "tired"}]}]}`,
			want:   `stop reason "tired"`,
		},
		{
			name:   "a pause that isn't a duration",
			script: `{"record": "/tmp/r", "prompts": [{"steps": [{"pause": "soon"}]}]}`,
			want:   "soon",
		},
		{
			name:   "a permission with no options",
			script: `{"record": "/tmp/r", "prompts": [{"steps": [{"permission": {"tool_call": "c", "title": "t", "options": []}}]}]}`,
			want:   "options",
		},
		{
			name:   "an error with no message",
			script: `{"record": "/tmp/r", "prompts": [{"steps": [{"error": {}}]}]}`,
			want:   "message",
		},
		{
			name:   "a child answering with a relative socket",
			script: `{"record": "/tmp/r", "prompts": [{"steps": [{"child_answering": {"socket": "serve.sock", "option": "allow"}}]}]}`,
			want:   "absolute",
		},
		{
			name:   "a reply outside a prompt",
			script: `{"record": "/tmp/r", "initialize": [{"reply": "hi"}]}`,
			want:   `step "reply" in initialize`,
		},
		{
			name:   "a stop outside a prompt",
			script: `{"record": "/tmp/r", "new_session": [{"stop": "end_turn"}]}`,
			want:   `step "stop" in new_session`,
		},
		{
			name:   "a permission outside a prompt",
			script: `{"record": "/tmp/r", "set_mode": [{"permission": {"tool_call": "c", "title": "t", "options": [{"id": "a", "name": "A", "kind": "allow_once"}]}}]}`,
			want:   `step "permission" in set_mode`,
		},
		{
			name:   "not JSON",
			script: `reply hello`,
			want:   "invalid",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := fakeagent.ParseScript([]byte(tt.script))
			if err == nil {
				t.Fatalf("ParseScript returned no error, want one mentioning %q", tt.want)
			}
			if !strings.Contains(err.Error(), tt.want) {
				t.Errorf("ParseScript returned %q, want it to mention %q", err, tt.want)
			}
		})
	}
}

func TestReadScriptFromAFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "script.json")
	if err := os.WriteFile(path, []byte(`{"record": "/tmp/r", "prompts": [{"steps": [{"reply": "Hello"}]}]}`), 0o600); err != nil {
		t.Fatalf("writing script: %v", err)
	}
	script, err := fakeagent.ReadScript(path)
	if err != nil {
		t.Fatalf("ReadScript returned %v, want no error", err)
	}
	if got := script.Prompts[0].Steps[0].Text; got != "Hello" {
		t.Errorf("first reply is %q, want %q", got, "Hello")
	}
}

func TestReadScriptFromAMissingFile(t *testing.T) {
	if _, err := fakeagent.ReadScript(filepath.Join(t.TempDir(), "missing.json")); err == nil {
		t.Error("ReadScript of a missing file returned no error, want one")
	}
}

func assertStep(t *testing.T, got, want fakeagent.Step) {
	t.Helper()

	if got.Kind != want.Kind {
		t.Errorf("kind is %q, want %q", got.Kind, want.Kind)
	}
	if got.Text != want.Text {
		t.Errorf("text is %q, want %q", got.Text, want.Text)
	}
	if !equalPtr(got.ToolCall, want.ToolCall) {
		t.Errorf("tool call is %+v, want %+v", got.ToolCall, want.ToolCall)
	}
	if len(got.Plan) != len(want.Plan) {
		t.Errorf("plan is %+v, want %+v", got.Plan, want.Plan)
	} else {
		for i := range got.Plan {
			if got.Plan[i] != want.Plan[i] {
				t.Errorf("plan entry %d is %+v, want %+v", i, got.Plan[i], want.Plan[i])
			}
		}
	}
	if (got.Permission == nil) != (want.Permission == nil) {
		t.Errorf("permission is %+v, want %+v", got.Permission, want.Permission)
	} else if got.Permission != nil {
		g, w := *got.Permission, *want.Permission
		if g.ToolCall != w.ToolCall || g.Title != w.Title || g.Kind != w.Kind || len(g.Options) != len(w.Options) {
			t.Errorf("permission is %+v, want %+v", g, w)
		} else {
			for i := range g.Options {
				if g.Options[i] != w.Options[i] {
					t.Errorf("permission option %d is %+v, want %+v", i, g.Options[i], w.Options[i])
				}
			}
		}
	}
	if !equalPtr(got.Error, want.Error) {
		t.Errorf("error is %+v, want %+v", got.Error, want.Error)
	}
	if !equalPtr(got.Answer, want.Answer) {
		t.Errorf("answer is %+v, want %+v", got.Answer, want.Answer)
	}
	if got.Pause != want.Pause {
		t.Errorf("pause is %v, want %v", got.Pause, want.Pause)
	}
	if got.ExitCode != want.ExitCode {
		t.Errorf("exit code is %d, want %d", got.ExitCode, want.ExitCode)
	}
	if got.StopReason != want.StopReason {
		t.Errorf("stop reason is %q, want %q", got.StopReason, want.StopReason)
	}
	if string(got.Update) != string(want.Update) {
		t.Errorf("update is %s, want %s", got.Update, want.Update)
	}
}

func equalPtr[T comparable](got, want *T) bool {
	if got == nil || want == nil {
		return got == want
	}
	return *got == *want
}

func TestAWaitForFileStepParses(t *testing.T) {
	script, err := fakeagent.ParseScript([]byte(`{"record": "/tmp/r", "prompts": [{"steps": [{"wait_for_file": "/tmp/gate"}]}]}`))
	if err != nil {
		t.Fatalf("ParseScript returned %v, want no error", err)
	}
	assertStep(t, script.Prompts[0].Steps[0], fakeagent.Step{Kind: fakeagent.StepWaitForFile})
	if got := script.Prompts[0].Steps[0].Path; got != "/tmp/gate" {
		t.Errorf("path is %q, want %q", got, "/tmp/gate")
	}
}

func TestAWaitForFileWithARelativePathIsAScriptError(t *testing.T) {
	_, err := fakeagent.ParseScript([]byte(`{"record": "/tmp/r", "prompts": [{"steps": [{"wait_for_file": "gate"}]}]}`))
	if err == nil || !strings.Contains(err.Error(), "absolute") {
		t.Errorf("ParseScript returned %v, want an error saying the path must be absolute", err)
	}
}
