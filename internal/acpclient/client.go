// Package acpclient is Chorale's side of an ACP connection to an agent's adapter. It is the only
// package that uses the ACP library, and it speaks to the rest of Chorale in Chorale's own types.
package acpclient

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"sync"
	"sync/atomic"

	acp "github.com/coder/acp-go-sdk"

	"github.com/ithinkicam/chorale/internal/content"
)

const (
	startingMode     = "auto"
	authRequiredCode = -32000
)

// The kinds of update an agent reports during a turn.
const (
	KindReply    = "reply"
	KindThought  = "thought"
	KindToolCall = "tool_call"
	KindPlan     = "plan"
)

var stopReasons = map[acp.StopReason]string{
	acp.StopReasonEndTurn:         "finished",
	acp.StopReasonMaxTokens:       "hit the token limit",
	acp.StopReasonMaxTurnRequests: "hit the turn limit",
	acp.StopReasonRefusal:         "refused",
	acp.StopReasonCancelled:       "cancelled",
}

var statuses = map[string]string{
	"pending":     "pending",
	"in_progress": "in progress",
	"completed":   "completed",
	"failed":      "failed",
}

// Update is one thing the agent reported during a turn. Kind says which of the other fields apply.
// For a tool call, Content is its content as last reported, and ContentChanged says this update
// replaced it.
type Update struct {
	Kind           string
	Text           string
	ToolCall       ToolCall
	Content        []content.Item
	ContentChanged bool
	Plan           []PlanEntry
}

// ToolCall is the whole of a tool call as last reported, with its status in words.
type ToolCall struct {
	ID     string
	Title  string
	Kind   string
	Status string
}

// PlanEntry is one entry of a plan, with its status in words.
type PlanEntry struct {
	Text   string
	Status string
}

// Permission is a permission request from the agent. Content is the request's own content, or
// when it carried none, the content last reported for its tool call.
type Permission struct {
	ToolCall string
	Title    string
	Content  []content.Item
	Options  []Option
}

// Option is one answer a permission request offers.
type Option struct {
	ID   string
	Name string
	Kind string
}

// Handler receives what the agent sends during a session.
type Handler interface {
	// Update receives each update the agent reports, in order.
	Update(Update)
	// RequestPermission answers a permission request with an option, or reports it cancelled.
	RequestPermission(ctx context.Context, p Permission) (option string, cancelled bool)
	// Skipped is told the kind of each update that Update doesn't cover.
	Skipped(kind string)
}

// Info is what the adapter reported while the session started.
type Info struct {
	ACPSession     string
	AdapterVersion string
}

// RemoteError is an error the adapter answered a request with.
type RemoteError struct {
	Code    int
	Message string
}

func (e *RemoteError) Error() string {
	return e.Message
}

// AuthRequiredError is the error Connect returns when the adapter says Claude Code needs a login.
type AuthRequiredError struct{}

func (*AuthRequiredError) Error() string {
	return "Claude Code needs you to log in. Log in to Claude Code in a terminal, then start the session again."
}

// Client is a connection to an adapter with one session.
type Client struct {
	conn    *acp.ClientSideConnection
	out     *sendTracker
	session acp.SessionId
}

// sendTracker remembers whether a write to the adapter has failed.
type sendTracker struct {
	w      io.Writer
	failed atomic.Bool
}

func (t *sendTracker) Write(p []byte) (int, error) {
	n, err := t.w.Write(p)
	if err != nil {
		t.failed.Store(true)
	}
	return n, err
}

// Connect speaks ACP on w and r. It initialises offering no capability, starts a session in the
// folder with no MCP servers, and sets the session's mode to auto. The handler h receives the
// session's updates.
func Connect(ctx context.Context, w io.Writer, r io.Reader, h Handler, folder string) (*Client, Info, error) {
	out := &sendTracker{w: w}
	conn := acp.NewClientSideConnection(&peer{h: h, toolCalls: make(map[acp.ToolCallId]trackedCall)}, out, r)

	init, err := conn.Initialize(ctx, acp.InitializeRequest{
		ProtocolVersion:    acp.ProtocolVersionNumber,
		ClientCapabilities: acp.ClientCapabilities{},
	})
	if err != nil {
		return nil, Info{}, fmt.Errorf("Claude Code's adapter did not initialize: %w", err) //nolint:staticcheck // the message starts with the name Claude Code
	}
	var info Info
	if init.AgentInfo != nil {
		info.AdapterVersion = init.AgentInfo.Version
	}

	session, err := conn.NewSession(ctx, acp.NewSessionRequest{Cwd: folder, McpServers: []acp.McpServer{}})
	if err != nil {
		if remote := asRemote(err); remote != nil && remote.Code == authRequiredCode {
			return nil, Info{}, &AuthRequiredError{}
		}
		return nil, Info{}, fmt.Errorf("Claude Code could not start a session: %w", err) //nolint:staticcheck // the message starts with the name Claude Code
	}
	info.ACPSession = string(session.SessionId)

	if _, err := conn.SetSessionMode(ctx, acp.SetSessionModeRequest{SessionId: session.SessionId, ModeId: startingMode}); err != nil {
		return nil, Info{}, fmt.Errorf("Claude Code could not start in auto mode: %w", err) //nolint:staticcheck // the message starts with the name Claude Code
	}
	return &Client{conn: conn, out: out, session: session.SessionId}, info, nil
}

// Prompt sends text as the session's next prompt and returns how the turn ended, in words.
// An error the adapter answered with is a *RemoteError. Any other error means no answer came,
// because the prompt couldn't be sent, or the connection or ctx ended first.
func (c *Client) Prompt(ctx context.Context, text string) (string, error) {
	resp, err := c.conn.Prompt(ctx, acp.PromptRequest{SessionId: c.session, Prompt: []acp.ContentBlock{acp.TextBlock(text)}})
	if err != nil {
		if remote := asRemote(err); remote != nil && ctx.Err() == nil && !c.closed() && !c.out.failed.Load() {
			return "", remote
		}
		return "", fmt.Errorf("no answer from Claude Code's adapter: %w", err)
	}
	if reason, ok := stopReasons[resp.StopReason]; ok {
		return reason, nil
	}
	return string(resp.StopReason), nil
}

// Cancel asks the adapter to end the current turn.
func (c *Client) Cancel(ctx context.Context) error {
	return c.conn.Cancel(ctx, acp.CancelNotification{SessionId: c.session})
}

func (c *Client) closed() bool {
	select {
	case <-c.conn.Done():
		return true
	default:
		return false
	}
}

// Done returns a channel that is closed once the connection ends.
func (c *Client) Done() <-chan struct{} {
	return c.conn.Done()
}

func asRemote(err error) *RemoteError {
	var re *acp.RequestError
	if !errors.As(err, &re) {
		return nil
	}
	return &RemoteError{Code: re.Code, Message: re.Message}
}

type trackedCall struct {
	ToolCall
	content []content.Item
}

type peer struct {
	h Handler

	mu        sync.Mutex
	toolCalls map[acp.ToolCallId]trackedCall
}

var _ acp.Client = (*peer)(nil)

func (p *peer) SessionUpdate(_ context.Context, n acp.SessionNotification) error {
	u := n.Update
	switch {
	case u.AgentMessageChunk != nil && u.AgentMessageChunk.Content.Text != nil:
		p.h.Update(Update{Kind: KindReply, Text: u.AgentMessageChunk.Content.Text.Text})
	case u.AgentThoughtChunk != nil && u.AgentThoughtChunk.Content.Text != nil:
		p.h.Update(Update{Kind: KindThought, Text: u.AgentThoughtChunk.Content.Text.Text})
	case u.ToolCall != nil:
		call := p.startToolCall(u.ToolCall)
		p.h.Update(Update{Kind: KindToolCall, ToolCall: call.ToolCall, Content: call.content, ContentChanged: true})
	case u.ToolCallUpdate != nil:
		call, changed := p.updateToolCall(u.ToolCallUpdate)
		p.h.Update(Update{Kind: KindToolCall, ToolCall: call.ToolCall, Content: call.content, ContentChanged: changed})
	case u.Plan != nil:
		entries := make([]PlanEntry, 0, len(u.Plan.Entries))
		for _, e := range u.Plan.Entries {
			entries = append(entries, PlanEntry{Text: e.Content, Status: inWords(string(e.Status))})
		}
		p.h.Update(Update{Kind: KindPlan, Plan: entries})
	default:
		p.h.Skipped(updateKind(u))
	}
	return nil
}

func (p *peer) startToolCall(tc *acp.SessionUpdateToolCall) trackedCall {
	call := trackedCall{
		ToolCall: ToolCall{
			ID:     string(tc.ToolCallId),
			Title:  tc.Title,
			Kind:   string(tc.Kind),
			Status: inWords(string(tc.Status)),
		},
		content: contentItems(tc.Content),
	}
	if call.Kind == "" {
		call.Kind = string(acp.ToolKindOther)
	}
	if call.Status == "" {
		call.Status = statuses["pending"]
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.toolCalls[tc.ToolCallId] = kept(call)
	return call
}

func (p *peer) updateToolCall(tu *acp.SessionToolCallUpdate) (call trackedCall, contentChanged bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	call, ok := p.toolCalls[tu.ToolCallId]
	if !ok {
		call = trackedCall{ToolCall: ToolCall{ID: string(tu.ToolCallId), Kind: string(acp.ToolKindOther), Status: statuses["pending"]}}
	}
	if items, ok := tu.Content.Value(); ok {
		call.content, contentChanged = contentItems(items), true
	}
	if title, ok := tu.Title.Value(); ok {
		call.Title = title
	}
	if kind, ok := tu.Kind.Value(); ok && kind != "" {
		call.Kind = string(kind)
	}
	if status, ok := tu.Status.Value(); ok {
		call.Status = inWords(string(status))
	}
	p.toolCalls[tu.ToolCallId] = kept(call)
	return call, contentChanged
}

// kept is what is remembered of a tool call. A finished one keeps its title, kind and status
// for a late update, and drops its content.
func kept(call trackedCall) trackedCall {
	if call.Status == statuses["completed"] || call.Status == statuses["failed"] {
		call.content = nil
	}
	return call
}

func (p *peer) currentContent(id acp.ToolCallId) []content.Item {
	p.mu.Lock()
	defer p.mu.Unlock()
	items := p.toolCalls[id].content
	if items == nil {
		return []content.Item{}
	}
	return slices.Clone(items)
}

func (p *peer) RequestPermission(ctx context.Context, r acp.RequestPermissionRequest) (acp.RequestPermissionResponse, error) {
	title, _ := r.ToolCall.Title.Value() // an untitled request is shown with an empty title
	perm := Permission{ToolCall: string(r.ToolCall.ToolCallId), Title: title}
	if items, ok := r.ToolCall.Content.Value(); ok {
		perm.Content = contentItems(items)
	} else {
		perm.Content = p.currentContent(r.ToolCall.ToolCallId)
	}
	for _, o := range r.Options {
		perm.Options = append(perm.Options, Option{ID: string(o.OptionId), Name: o.Name, Kind: string(o.Kind)})
	}
	option, cancelled := p.h.RequestPermission(ctx, perm)
	if cancelled {
		return acp.RequestPermissionResponse{Outcome: acp.NewRequestPermissionOutcomeCancelled()}, nil
	}
	return acp.RequestPermissionResponse{Outcome: acp.NewRequestPermissionOutcomeSelected(acp.PermissionOptionId(option))}, nil
}

func (p *peer) CompleteElicitation(context.Context, acp.CompleteElicitationNotification) error {
	return nil
}

func (p *peer) CreateElicitation(context.Context, acp.CreateElicitationRequest) (acp.CreateElicitationResponse, error) {
	return acp.CreateElicitationResponse{}, acp.NewMethodNotFound("elicitation/create")
}

func (p *peer) ReadTextFile(context.Context, acp.ReadTextFileRequest) (acp.ReadTextFileResponse, error) {
	return acp.ReadTextFileResponse{}, acp.NewMethodNotFound("fs/read_text_file")
}

func (p *peer) WriteTextFile(context.Context, acp.WriteTextFileRequest) (acp.WriteTextFileResponse, error) {
	return acp.WriteTextFileResponse{}, acp.NewMethodNotFound("fs/write_text_file")
}

func (p *peer) CreateTerminal(context.Context, acp.CreateTerminalRequest) (acp.CreateTerminalResponse, error) {
	return acp.CreateTerminalResponse{}, acp.NewMethodNotFound("terminal/create")
}

func (p *peer) KillTerminal(context.Context, acp.KillTerminalRequest) (acp.KillTerminalResponse, error) {
	return acp.KillTerminalResponse{}, acp.NewMethodNotFound("terminal/kill")
}

func (p *peer) TerminalOutput(context.Context, acp.TerminalOutputRequest) (acp.TerminalOutputResponse, error) {
	return acp.TerminalOutputResponse{}, acp.NewMethodNotFound("terminal/output")
}

func (p *peer) ReleaseTerminal(context.Context, acp.ReleaseTerminalRequest) (acp.ReleaseTerminalResponse, error) {
	return acp.ReleaseTerminalResponse{}, acp.NewMethodNotFound("terminal/release")
}

func (p *peer) WaitForTerminalExit(context.Context, acp.WaitForTerminalExitRequest) (acp.WaitForTerminalExitResponse, error) {
	return acp.WaitForTerminalExitResponse{}, acp.NewMethodNotFound("terminal/wait_for_exit")
}

func contentItems(in []acp.ToolCallContent) []content.Item {
	items := make([]content.Item, 0, len(in))
	for _, c := range in {
		switch {
		case c.Diff != nil:
			items = append(items, content.Item{Type: content.TypeDiff, Path: c.Diff.Path, OldText: c.Diff.OldText, NewText: c.Diff.NewText})
		case c.Content != nil && c.Content.Content.Text != nil:
			text, cut := content.Cut(c.Content.Content.Text.Text, content.TextBudget)
			items = append(items, content.Item{Type: content.TypeText, Text: text, Cut: cut})
		case c.Content != nil:
			items = append(items, content.Item{Type: content.TypeOther, ContentType: blockType(c.Content.Content)})
		case c.Terminal != nil:
			items = append(items, content.Item{Type: content.TypeOther, ContentType: "terminal"})
		case c.Session != nil:
			items = append(items, content.Item{Type: content.TypeOther, ContentType: "session"})
		}
	}
	return items
}

func blockType(b acp.ContentBlock) string {
	switch {
	case b.Image != nil:
		return "image"
	case b.Audio != nil:
		return "audio"
	case b.ResourceLink != nil:
		return "resource_link"
	default:
		return "resource"
	}
}

func inWords(status string) string {
	if words, ok := statuses[status]; ok {
		return words
	}
	return status
}

func updateKind(u acp.SessionUpdate) string {
	data, err := json.Marshal(u)
	if err != nil {
		return "unknown"
	}
	var tagged struct {
		SessionUpdate string `json:"sessionUpdate"`
	}
	if json.Unmarshal(data, &tagged) != nil || tagged.SessionUpdate == "" {
		return "unknown"
	}
	return tagged.SessionUpdate
}
