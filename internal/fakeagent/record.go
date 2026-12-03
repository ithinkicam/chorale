package fakeagent

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

const (
	agentFile    = "agent.json"
	messagesFile = "messages.jsonl"
	childrenFile = "children.jsonl"
	answersFile  = "answers.jsonl"
	finishedFile = "terminated.jsonl"
)

// Record is what a fake agent and its children wrote to their record folder.
type Record struct {
	PID      int               `json:"pid"`
	Dir      string            `json:"dir"`
	Args     []string          `json:"args"`
	Env      map[string]string `json:"env"`
	Messages []Message         `json:"-"`
	Children []Child           `json:"-"`
	Answers  []AnswerResult    `json:"-"`
	// Terminated holds the children that finished handling SIGTERM before they exited.
	Terminated []int `json:"-"`
}

// Message is one ACP message the agent received, as it crossed the pipe.
type Message struct {
	Raw    json.RawMessage `json:"-"`
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
	Result json.RawMessage `json:"result"`
	Error  json.RawMessage `json:"error"`
}

// Child is a process the agent started.
type Child struct {
	Kind string `json:"kind"`
	PID  int    `json:"pid"`
}

// AnswerResult is how a child's attempt to answer a permission request through the service ended.
// Outcome is "answered", "closed" or "failed".
type AnswerResult struct {
	PID     int    `json:"pid"`
	Parent  int    `json:"parent"`
	Group   int    `json:"group"`
	Outcome string `json:"outcome"`
	Error   string `json:"error,omitempty"`
}

// ReadRecord reads the record folder at dir.
func ReadRecord(dir string) (*Record, error) {
	data, err := os.ReadFile(filepath.Join(dir, agentFile)) //nolint:gosec // the record folder the caller names
	if err != nil {
		return nil, err
	}
	var rec Record
	if err := json.Unmarshal(data, &rec); err != nil {
		return nil, fmt.Errorf("reading %s: %w", agentFile, err)
	}
	if err := readLines(filepath.Join(dir, messagesFile), func(line []byte) error {
		m := Message{Raw: line}
		if err := json.Unmarshal(line, &m); err != nil {
			return err
		}
		rec.Messages = append(rec.Messages, m)
		return nil
	}); err != nil {
		return nil, err
	}
	if err := readLines(filepath.Join(dir, childrenFile), func(line []byte) error {
		var c Child
		if err := json.Unmarshal(line, &c); err != nil {
			return err
		}
		rec.Children = append(rec.Children, c)
		return nil
	}); err != nil {
		return nil, err
	}
	if err := readLines(filepath.Join(dir, finishedFile), func(line []byte) error {
		var pid int
		if err := json.Unmarshal(line, &pid); err != nil {
			return err
		}
		rec.Terminated = append(rec.Terminated, pid)
		return nil
	}); err != nil {
		return nil, err
	}
	if err := readLines(filepath.Join(dir, answersFile), func(line []byte) error {
		var a AnswerResult
		if err := json.Unmarshal(line, &a); err != nil {
			return err
		}
		rec.Answers = append(rec.Answers, a)
		return nil
	}); err != nil {
		return nil, err
	}
	return &rec, nil
}

// Methods lists the method of every request and notification the agent received, in order.
func (r *Record) Methods() []string {
	var methods []string
	for _, m := range r.Messages {
		if m.Method != "" {
			methods = append(methods, m.Method)
		}
	}
	return methods
}

// Received lists the messages the agent received with the given method.
func (r *Record) Received(method string) []Message {
	var found []Message
	for _, m := range r.Messages {
		if m.Method == method {
			found = append(found, m)
		}
	}
	return found
}

// Responses lists the client's answers to the agent's own requests.
func (r *Record) Responses() []Message {
	var found []Message
	for _, m := range r.Messages {
		if m.Method == "" {
			found = append(found, m)
		}
	}
	return found
}

func readLines(path string, each func([]byte) error) error {
	data, err := os.ReadFile(path) //nolint:gosec // a file in the record folder the caller names
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	sc := bufio.NewScanner(bytes.NewReader(data))
	sc.Buffer(nil, len(data)+1)
	for sc.Scan() {
		line := bytes.TrimSpace(sc.Bytes())
		if len(line) == 0 {
			continue
		}
		if err := each(append([]byte(nil), line...)); err != nil {
			return fmt.Errorf("reading %s: %w", filepath.Base(path), err)
		}
	}
	return sc.Err()
}

func writeAgent(dir string, args []string) error {
	wd, err := os.Getwd()
	if err != nil {
		return err
	}
	env := make(map[string]string)
	for _, entry := range os.Environ() {
		if k, v, ok := strings.Cut(entry, "="); ok {
			env[k] = v
		}
	}
	data, err := json.Marshal(Record{PID: os.Getpid(), Dir: wd, Args: args, Env: env})
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, agentFile), append(data, '\n'), 0o600)
}

func appendLine(path string, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600) //nolint:gosec // a file in the script's record folder
	if err != nil {
		return err
	}
	_, writeErr := f.Write(append(data, '\n'))
	closeErr := f.Close()
	if writeErr != nil {
		return writeErr
	}
	return closeErr
}

// lineRecorder writes each complete line that passes through it to a file.
type lineRecorder struct {
	mu      sync.Mutex
	f       *os.File
	partial []byte
	err     error
}

func (l *lineRecorder) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.partial = append(l.partial, p...)
	for {
		i := bytes.IndexByte(l.partial, '\n')
		if i < 0 {
			break
		}
		line := l.partial[:i+1]
		if len(bytes.TrimSpace(line)) > 0 && l.err == nil {
			_, l.err = l.f.Write(line)
		}
		l.partial = l.partial[i+1:]
	}
	return len(p), nil
}
