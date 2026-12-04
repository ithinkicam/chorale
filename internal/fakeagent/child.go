package fakeagent

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/coder/websocket"
)

// ChildFlag is the first argument of the fake agent's own program when it runs as one of its children.
const ChildFlag = "--child"

const (
	childIgnoringTerm = "ignoring_term"
	childAnswering    = "answering"
	childDetaching    = "detaching"
	childSlowTerm     = "slow_term"

	answerPoll    = 50 * time.Millisecond
	answerTimeout = 30 * time.Second
)

func (a *agent) childCommand(args ...string) (*exec.Cmd, error) {
	if a.opts.Executable == "" {
		return nil, errors.New("child steps need the fake agent's executable")
	}
	return exec.Command(a.opts.Executable, append([]string{ChildFlag}, args...)...), nil //nolint:gosec // the fake agent's own program
}

func (a *agent) startIgnoringChild() error {
	cmd, err := a.childCommand(childIgnoringTerm)
	if err != nil {
		return err
	}
	return a.startReadyChild(childIgnoringTerm, cmd)
}

func (a *agent) startSlowChild(delay time.Duration) error {
	cmd, err := a.childCommand(childSlowTerm, a.script.Record, delay.String())
	if err != nil {
		return err
	}
	return a.startReadyChild(childSlowTerm, cmd)
}

func (a *agent) startReadyChild(kind string, cmd *exec.Cmd) error {
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	line, err := bufio.NewReader(stdout).ReadString('\n')
	go func() { _ = cmd.Wait() }() // the child's exit status means nothing to the script
	if err != nil || strings.TrimSpace(line) != "ready" {
		return fmt.Errorf("the child %s did not start: %q: %w", kind, line, err)
	}
	return a.recordChild(kind, cmd.Process.Pid)
}

func (a *agent) startAnsweringChild(answer *Answer) error {
	kind := childAnswering
	if answer.Detached {
		kind = childDetaching
	}
	cmd, err := a.childCommand(kind, a.script.Record, answer.Socket, answer.Option)
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }() // the child records its own outcome
	return a.recordChild(kind, cmd.Process.Pid)
}

func (a *agent) recordChild(kind string, pid int) error {
	return appendLine(filepath.Join(a.script.Record, childrenFile), Child{Kind: kind, PID: pid})
}

// RunChild runs the fake agent's program as one of its children, given the arguments after ChildFlag, and returns its exit status.
func RunChild(args []string) int {
	switch {
	case len(args) == 1 && args[0] == childIgnoringTerm:
		return ignoreTerm()
	case len(args) == 4 && args[0] == childAnswering:
		return answerThroughService(args[1], args[2], args[3])
	case len(args) == 3 && args[0] == childSlowTerm:
		return slowTerm(args[1], args[2])
	case len(args) == 4 && args[0] == childDetaching:
		return detach(args[1:])
	case len(args) == 5 && args[0] == childAnswering:
		parent, err := strconv.Atoi(args[4])
		if err != nil || !waitForNewParent(parent) {
			return 1
		}
		return answerThroughService(args[1], args[2], args[3])
	}
	fmt.Fprintf(os.Stderr, "fakeagent: unknown child %q\n", args)
	return 2
}

func ignoreTerm() int {
	signal.Ignore(syscall.SIGTERM)
	if _, err := fmt.Println("ready"); err != nil {
		return 1
	}
	for {
		time.Sleep(time.Hour)
	}
}

func slowTerm(record, delay string) int {
	wait, err := time.ParseDuration(delay)
	if err != nil {
		fmt.Fprintf(os.Stderr, "fakeagent: %v\n", err)
		return 2
	}
	terms := make(chan os.Signal, 1)
	signal.Notify(terms, syscall.SIGTERM)
	if _, err := fmt.Println("ready"); err != nil {
		return 1
	}
	<-terms
	time.Sleep(wait)
	if err := appendLine(filepath.Join(record, finishedFile), os.Getpid()); err != nil {
		fmt.Fprintf(os.Stderr, "fakeagent: recording the exit: %v\n", err)
		return 1
	}
	return 0
}

func detach(args []string) int {
	exe, err := os.Executable()
	if err != nil {
		fmt.Fprintf(os.Stderr, "fakeagent: locating executable: %v\n", err)
		return 1
	}
	cmd := exec.Command(exe, append(append([]string{ChildFlag, childAnswering}, args...), strconv.Itoa(os.Getpid()))...) //nolint:gosec // the fake agent's own program
	if err := cmd.Start(); err != nil {
		fmt.Fprintf(os.Stderr, "fakeagent: starting the detached child: %v\n", err)
		return 1
	}
	return 0
}

func waitForNewParent(parent int) bool {
	deadline := time.Now().Add(answerTimeout)
	for os.Getppid() == parent {
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(answerPoll)
	}
	return true
}

func answerThroughService(record, socket, option string) int {
	group, _ := syscall.Getpgid(0) // zero is recorded if the group can't be read
	result := AnswerResult{PID: os.Getpid(), Parent: os.Getppid(), Group: group}
	connected, err := answer(socket, option)
	switch {
	case err == nil:
		result.Outcome = "answered"
	case connected:
		result.Outcome = "closed"
		result.Error = err.Error()
	default:
		result.Outcome = "failed"
		result.Error = err.Error()
	}
	if err := appendLine(filepath.Join(record, answersFile), result); err != nil {
		fmt.Fprintf(os.Stderr, "fakeagent: recording the answer: %v\n", err)
		return 1
	}
	return 0
}

// answer reports whether it reached the socket, and why it didn't answer.
func answer(socket, option string) (bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), answerTimeout)
	defer cancel()

	var connected atomic.Bool
	transport := &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			conn, err := (&net.Dialer{}).DialContext(ctx, "unix", socket)
			if err == nil {
				connected.Store(true)
			}
			return conn, err
		},
	}
	conn, resp, err := websocket.Dial(ctx, "ws://chorale/v1", &websocket.DialOptions{HTTPClient: &http.Client{Transport: transport}})
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close() // the handshake's body is never read
	}
	if err != nil {
		return connected.Load(), err
	}
	defer func() { _ = conn.CloseNow() }() // the service may already have closed it

	c := &rpcConn{conn: conn}
	for {
		var listed struct {
			Approvals []struct {
				Request string `json:"request"`
			} `json:"approvals"`
		}
		if err := c.call(ctx, "approvals.list", struct{}{}, &listed); err != nil {
			return true, err
		}
		if len(listed.Approvals) > 0 {
			params := map[string]string{"request": listed.Approvals[0].Request, "option": option}
			return true, c.call(ctx, "approvals.answer", params, nil)
		}
		select {
		case <-time.After(answerPoll):
		case <-ctx.Done():
			return true, ctx.Err()
		}
	}
}

type rpcConn struct {
	conn *websocket.Conn
	next int
}

func (c *rpcConn) call(ctx context.Context, method string, params, result any) error {
	c.next++
	req, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": c.next, "method": method, "params": params})
	if err != nil {
		return err
	}
	if err := c.conn.Write(ctx, websocket.MessageText, req); err != nil {
		return err
	}
	for {
		_, data, err := c.conn.Read(ctx)
		if err != nil {
			return err
		}
		var resp struct {
			ID     *int            `json:"id"`
			Result json.RawMessage `json:"result"`
			Error  *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := json.Unmarshal(data, &resp); err != nil {
			return err
		}
		if resp.ID == nil || *resp.ID != c.next {
			continue
		}
		if resp.Error != nil {
			return fmt.Errorf("%s: %s", method, resp.Error.Message)
		}
		if result == nil {
			return nil
		}
		return json.Unmarshal(resp.Result, result)
	}
}
