package fakeagent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
	"time"

	acp "github.com/coder/acp-go-sdk"
)

// Options are what Serve needs from the process it runs in.
type Options struct {
	// Stderr receives the text of stderr steps. It defaults to os.Stderr.
	Stderr io.Writer
	// Exit ends the process for exit steps. It defaults to os.Exit.
	Exit func(code int)
	// Executable is the fake agent's own program, which child steps start. Child steps fail without it.
	Executable string
	// Args are the process's arguments, kept in the record.
	Args []string
}

var errExited = errors.New("the fake agent exited")

// Serve speaks ACP on in and out, following script, until the client closes the connection.
func Serve(script *Script, in io.Reader, out io.Writer, opts Options) error {
	if err := os.MkdirAll(script.Record, 0o700); err != nil {
		return err
	}
	if err := os.Chmod(script.Record, 0o700); err != nil { //nolint:gosec // a folder needs its search bit
		return err
	}
	if err := writeAgent(script.Record, opts.Args); err != nil {
		return fmt.Errorf("recording the agent: %w", err)
	}
	messages, err := os.OpenFile(filepath.Join(script.Record, messagesFile), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	recorder := &lineRecorder{f: messages}

	if opts.Stderr == nil {
		opts.Stderr = os.Stderr
	}
	if opts.Exit == nil {
		opts.Exit = os.Exit
	}
	a := &agent{script: script, opts: opts, out: out, connected: make(chan struct{})}
	a.conn = acp.NewAgentSideConnection(a, out, io.TeeReader(in, recorder))
	close(a.connected)
	<-a.conn.Done()

	recorder.mu.Lock()
	recordErr := recorder.err
	recorder.mu.Unlock()
	closeErr := messages.Close()
	if recordErr != nil {
		return fmt.Errorf("recording messages: %w", recordErr)
	}
	return closeErr
}

type agent struct {
	script *Script
	opts   Options
	out    io.Writer
	conn   *acp.AgentSideConnection
	// connected is closed once conn is set, which can be after the first request arrives.
	connected chan struct{}

	mu      sync.Mutex
	prompts int
}

var _ acp.Agent = (*agent)(nil)

func (a *agent) Initialize(ctx context.Context, _ acp.InitializeRequest) (acp.InitializeResponse, error) {
	if _, err := a.run(ctx, "", a.script.Initialize); err != nil {
		return acp.InitializeResponse{}, err
	}
	resp := acp.InitializeResponse{ProtocolVersion: acp.ProtocolVersionNumber}
	if info := a.script.AgentInfo; info != nil {
		resp.AgentInfo = &acp.Implementation{Name: info.Name, Version: info.Version}
	}
	return resp, nil
}

func (a *agent) NewSession(ctx context.Context, _ acp.NewSessionRequest) (acp.NewSessionResponse, error) {
	if _, err := a.run(ctx, "", a.script.NewSession); err != nil {
		return acp.NewSessionResponse{}, err
	}
	return acp.NewSessionResponse{SessionId: acp.SessionId(a.script.SessionID)}, nil
}

func (a *agent) SetSessionMode(ctx context.Context, p acp.SetSessionModeRequest) (acp.SetSessionModeResponse, error) {
	if _, err := a.run(ctx, p.SessionId, a.script.SetMode); err != nil {
		return acp.SetSessionModeResponse{}, err
	}
	return acp.SetSessionModeResponse{}, nil
}

func (a *agent) Prompt(ctx context.Context, p acp.PromptRequest) (acp.PromptResponse, error) {
	prompt := a.nextPrompt()
	reason, err := a.run(ctx, p.SessionId, prompt.Steps)
	if err != nil {
		return acp.PromptResponse{}, err
	}
	if reason != "" {
		return acp.PromptResponse{StopReason: reason}, nil
	}
	if ctx.Err() == nil {
		return acp.PromptResponse{StopReason: acp.StopReasonEndTurn}, nil
	}
	reason, err = a.run(context.WithoutCancel(ctx), p.SessionId, prompt.OnCancel)
	if err != nil {
		return acp.PromptResponse{}, err
	}
	if reason != "" {
		return acp.PromptResponse{StopReason: reason}, nil
	}
	return acp.PromptResponse{StopReason: acp.StopReasonCancelled}, nil
}

func (a *agent) nextPrompt() Prompt {
	a.mu.Lock()
	defer a.mu.Unlock()
	n := a.prompts
	a.prompts++
	if len(a.script.Prompts) == 0 {
		return Prompt{}
	}
	return a.script.Prompts[min(n, len(a.script.Prompts)-1)]
}

func (a *agent) Cancel(context.Context, acp.CancelNotification) error { return nil }

func (a *agent) Authenticate(context.Context, acp.AuthenticateRequest) (acp.AuthenticateResponse, error) {
	return acp.AuthenticateResponse{}, acp.NewMethodNotFound("authenticate")
}

func (a *agent) Logout(context.Context, acp.LogoutRequest) (acp.LogoutResponse, error) {
	return acp.LogoutResponse{}, acp.NewMethodNotFound("logout")
}

func (a *agent) CloseSession(context.Context, acp.CloseSessionRequest) (acp.CloseSessionResponse, error) {
	return acp.CloseSessionResponse{}, acp.NewMethodNotFound("session/close")
}

func (a *agent) DeleteSession(context.Context, acp.DeleteSessionRequest) (acp.DeleteSessionResponse, error) {
	return acp.DeleteSessionResponse{}, acp.NewMethodNotFound("session/delete")
}

func (a *agent) ListSessions(context.Context, acp.ListSessionsRequest) (acp.ListSessionsResponse, error) {
	return acp.ListSessionsResponse{}, acp.NewMethodNotFound("session/list")
}

func (a *agent) ResumeSession(context.Context, acp.ResumeSessionRequest) (acp.ResumeSessionResponse, error) {
	return acp.ResumeSessionResponse{}, acp.NewMethodNotFound("session/resume")
}

func (a *agent) SetSessionConfigOption(context.Context, acp.SetSessionConfigOptionRequest) (acp.SetSessionConfigOptionResponse, error) {
	return acp.SetSessionConfigOptionResponse{}, acp.NewMethodNotFound("session/set_config_option")
}

// run follows steps until one ends the request or ctx is cancelled. A non-empty
// stop reason or an error ends the request.
func (a *agent) run(ctx context.Context, session acp.SessionId, steps []Step) (acp.StopReason, error) {
	<-a.connected
	send := context.WithoutCancel(ctx)
	for _, step := range steps {
		if ctx.Err() != nil {
			return "", nil
		}
		switch step.Kind {
		case StepStop:
			return acp.StopReason(step.StopReason), nil
		case StepError:
			code := step.Error.Code
			if code == 0 {
				code = -32603
			}
			return "", acp.NewRequestError(code, step.Error.Message, nil)
		case StepExit:
			a.opts.Exit(step.ExitCode)
			return "", errExited
		case StepIgnore:
			<-a.conn.Done()
			return "", errExited
		case StepCloseOutput:
			if c, ok := a.out.(io.Closer); ok {
				_ = c.Close() // the connection ends either way
			}
			<-ctx.Done()
			return "", errExited
		case StepWaitForFile:
			if err := waitForFile(ctx, step.Path); err != nil {
				return "", err
			}
		case StepPause:
			select {
			case <-time.After(step.Pause):
			case <-ctx.Done():
			}
		case StepStderr:
			if _, err := fmt.Fprintln(a.opts.Stderr, step.Text); err != nil {
				return "", err
			}
		case StepPermission:
			request, err := permissionRequest(session, step.Permission)
			if err != nil {
				return "", err
			}
			if step.Permission.NoWait {
				go func() { _, _ = a.conn.RequestPermission(send, request) }() // nobody waits on the answer
				continue
			}
			if _, err := a.conn.RequestPermission(send, request); err != nil {
				return "", err
			}
		case StepChildIgnoringTerm:
			if err := a.startIgnoringChild(); err != nil {
				return "", err
			}
		case StepChildSlowTerm:
			if err := a.startSlowChild(step.Pause); err != nil {
				return "", err
			}
		case StepChildAnswering:
			if err := a.startAnsweringChild(step.Answer); err != nil {
				return "", err
			}
		default:
			update, err := sessionUpdate(step)
			if err != nil {
				return "", err
			}
			if err := a.conn.SessionUpdate(send, acp.SessionNotification{SessionId: session, Update: update}); err != nil {
				return "", err
			}
		}
	}
	return "", nil
}

func sessionUpdate(step Step) (acp.SessionUpdate, error) {
	switch step.Kind {
	case StepReply:
		return acp.UpdateAgentMessageText(step.Text), nil
	case StepThought:
		return acp.UpdateAgentThoughtText(step.Text), nil
	case StepToolCall:
		tc := step.ToolCall
		content, err := toolContent(tc.Content)
		if err != nil {
			return acp.SessionUpdate{}, err
		}
		var opts []acp.ToolCallStartOpt
		if content != nil {
			opts = append(opts, acp.WithStartContent(content))
		}
		if tc.Kind != "" {
			opts = append(opts, acp.WithStartKind(acp.ToolKind(tc.Kind)))
		}
		if tc.Status != "" {
			opts = append(opts, acp.WithStartStatus(acp.ToolCallStatus(tc.Status)))
		}
		return acp.StartToolCall(acp.ToolCallId(tc.ID), tc.Title, opts...), nil
	case StepToolUpdate:
		tc := step.ToolCall
		content, err := toolContent(tc.Content)
		if err != nil {
			return acp.SessionUpdate{}, err
		}
		var opts []acp.ToolCallUpdateOpt
		if content != nil {
			opts = append(opts, acp.WithUpdateContent(content))
		}
		if tc.Title != "" {
			opts = append(opts, acp.WithUpdateTitle(tc.Title))
		}
		if tc.Kind != "" {
			opts = append(opts, acp.WithUpdateKind(acp.ToolKind(tc.Kind)))
		}
		if tc.Status != "" {
			opts = append(opts, acp.WithUpdateStatus(acp.ToolCallStatus(tc.Status)))
		}
		return acp.UpdateToolCall(acp.ToolCallId(tc.ID), opts...), nil
	case StepPlan:
		entries := make([]acp.PlanEntry, 0, len(step.Plan))
		for _, e := range step.Plan {
			entries = append(entries, acp.PlanEntry{
				Content:  e.Content,
				Priority: acp.PlanEntryPriority(e.Priority),
				Status:   acp.PlanEntryStatus(e.Status),
			})
		}
		return acp.UpdatePlan(entries...), nil
	case StepUpdate:
		var update acp.SessionUpdate
		if err := json.Unmarshal(step.Update, &update); err != nil {
			return acp.SessionUpdate{}, fmt.Errorf("update step: %w", err)
		}
		return update, nil
	}
	return acp.SessionUpdate{}, fmt.Errorf("unknown step %q", step.Kind)
}

// toolContent reads a content member, which is nil when the step left it out.
func toolContent(raw *json.RawMessage) ([]acp.ToolCallContent, error) {
	if raw == nil {
		return nil, nil
	}
	var content []acp.ToolCallContent
	if err := json.Unmarshal(*raw, &content); err != nil {
		return nil, fmt.Errorf("tool call content: %w", err)
	}
	return content, nil
}

func permissionRequest(session acp.SessionId, p *Permission) (acp.RequestPermissionRequest, error) {
	options := make([]acp.PermissionOption, 0, len(p.Options))
	for _, o := range p.Options {
		options = append(options, acp.PermissionOption{
			OptionId: acp.PermissionOptionId(o.ID),
			Name:     o.Name,
			Kind:     acp.PermissionOptionKind(o.Kind),
		})
	}
	toolCall := acp.ToolCallUpdate{
		ToolCallId: acp.ToolCallId(p.ToolCall),
		Title:      acp.PatchSet(p.Title),
	}
	if p.Kind != "" {
		toolCall.Kind = acp.PatchSet(acp.ToolKind(p.Kind))
	}
	content, err := toolContent(p.Content)
	if err != nil {
		return acp.RequestPermissionRequest{}, err
	}
	if content != nil {
		toolCall.Content = acp.PatchSet(content)
	}
	return acp.RequestPermissionRequest{SessionId: session, ToolCall: toolCall, Options: options}, nil
}

func waitForFile(ctx context.Context, path string) error {
	deadline := time.After(WaitForFileLimit)
	for {
		if _, err := os.Stat(path); err == nil {
			return nil
		}
		select {
		case <-time.After(10 * time.Millisecond):
		case <-deadline:
			return acp.NewRequestError(-32603, fmt.Sprintf("the file %s did not appear within %v", path, WaitForFileLimit), nil)
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}
