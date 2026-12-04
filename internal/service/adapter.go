package service

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"strings"
	"sync"
	"syscall"
	"time"
)

// StopGrace is how long a stopped adapter's process group has after SIGTERM before SIGKILL.
const StopGrace = 5 * time.Second

// maxLogLine is the longest line of the adapter's standard error the log keeps whole.
const maxLogLine = 1024 * 1024

var errAdapterStopped = errors.New("the session stopped before its adapter started")

type adapterProcess struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	stdout io.ReadCloser
	exited chan struct{}
	// ended is closed once endGroup has finished with the adapter's process group.
	ended   chan struct{}
	endOnce sync.Once

	mu       sync.Mutex
	stopping bool
	state    *exec.ExitError
	err      error
}

type adapterGroup struct {
	mu      sync.Mutex
	stopped bool
	proc    *adapterProcess
}

func (g *adapterGroup) start(session, path string, args []string, folder string, env []string, logger *log.Logger) (*adapterProcess, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.stopped {
		return nil, errAdapterStopped
	}
	cmd := exec.Command(path, args...) //nolint:gosec // the adapter is the command the service was started with
	cmd.Dir = folder
	cmd.Env = env
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, stdoutWriter, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	cmd.Stdout = stdoutWriter
	stderr, stderrWriter, err := os.Pipe()
	if err != nil {
		_ = stdout.Close()       // never used
		_ = stdoutWriter.Close() // never used
		return nil, err
	}
	cmd.Stderr = stderrWriter
	err = cmd.Start()
	_ = stdoutWriter.Close() // the adapter holds its own copy
	_ = stderrWriter.Close() // the adapter holds its own copy
	if err != nil {
		_ = stdout.Close()                                                                // never used
		_ = stderr.Close()                                                                // never used
		return nil, fmt.Errorf("Claude Code's adapter %s could not start: %w", path, err) //nolint:staticcheck // the message starts with the name Claude Code
	}
	logger.Printf("%s: adapter started as process group %d", session, cmd.Process.Pid)
	p := &adapterProcess{cmd: cmd, stdin: stdin, stdout: stdout, exited: make(chan struct{}), ended: make(chan struct{})}
	go func() {
		defer func() { _ = stderr.Close() }() // read to its end
		logLines(stderr, func(line string) { logger.Printf("%s: adapter: %s", session, line) })
		_, _ = io.Copy(io.Discard, stderr) // the adapter must never write to a closed pipe
	}()
	go func() {
		err := cmd.Wait()
		p.mu.Lock()
		if !errors.As(err, &p.state) {
			p.err = err
		}
		p.mu.Unlock()
		close(p.exited)
	}()
	g.proc = p
	return p, nil
}

func (g *adapterGroup) pid() int {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.proc == nil {
		return 0
	}
	select {
	case <-g.proc.ended:
		return 0
	default:
		return g.proc.cmd.Process.Pid
	}
}

// waitEnded waits up to limit for a started adapter's process group to end, and reports whether it did.
func (g *adapterGroup) waitEnded(limit time.Duration) bool {
	g.mu.Lock()
	p := g.proc
	g.mu.Unlock()
	if p == nil {
		return true
	}
	select {
	case <-p.ended:
		return true
	case <-time.After(limit):
		return false
	}
}

// stop ends the adapter's process group, with SIGKILL if SIGTERM hasn't ended it within StopGrace.
func (g *adapterGroup) stop() {
	g.mu.Lock()
	g.stopped = true
	p := g.proc
	g.mu.Unlock()
	if p == nil {
		return
	}
	p.mu.Lock()
	p.stopping = true
	p.mu.Unlock()
	p.endGroup()
	<-p.exited
}

// endGroup sends SIGTERM to the adapter's process group, and SIGKILL if the adapter hasn't
// exited and the group emptied within StopGrace, then waits up to killWait for it to empty. A
// second call waits for the first to finish.
func (p *adapterProcess) endGroup() {
	p.endOnce.Do(func() {
		defer close(p.ended)
		p.signalGroup()
	})
	<-p.ended
}

func (p *adapterProcess) signalGroup() {
	pgid := p.cmd.Process.Pid
	if syscall.Kill(-pgid, syscall.SIGTERM) != nil {
		return
	}
	deadline := time.Now().Add(StopGrace)
	for time.Now().Before(deadline) {
		select {
		case <-p.exited:
			if syscall.Kill(-pgid, 0) != nil {
				return
			}
		default:
		}
		time.Sleep(50 * time.Millisecond)
	}
	_ = syscall.Kill(-pgid, syscall.SIGKILL) // the group may have emptied since
	for deadline := time.Now().Add(killWait); syscall.Kill(-pgid, 0) == nil && time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)
	}
}

// killWait is how long endGroup waits for the group to empty after SIGKILL.
const killWait = time.Second

// logLines calls logLine with each line of r, cutting a line longer than maxLogLine short,
// until r ends or fails.
func logLines(r io.Reader, logLine func(string)) {
	lines := bufio.NewReaderSize(r, maxLogLine)
	for {
		line, err := lines.ReadSlice('\n')
		text := strings.TrimSuffix(string(line), "\n")
		if errors.Is(err, bufio.ErrBufferFull) {
			text = fmt.Sprintf("%s [cut off at %d bytes]", text, maxLogLine)
			for errors.Is(err, bufio.ErrBufferFull) {
				_, err = lines.ReadSlice('\n')
			}
		}
		if text != "" || err == nil {
			logLine(text)
		}
		if err != nil {
			return
		}
	}
}

// exitMessage describes how the adapter ended, and reports whether the service asked it to.
func (p *adapterProcess) exitMessage() (string, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	switch {
	case p.stopping:
		return "", true
	case p.err != nil:
		return fmt.Sprintf("Claude Code stopped unexpectedly: %v.", p.err), false
	case p.state == nil:
		return "Claude Code stopped unexpectedly with exit code 0.", false
	}
	if status, ok := p.state.Sys().(syscall.WaitStatus); ok && status.Signaled() { //nolint:misspell // Signaled is the standard library's name
		return fmt.Sprintf("Claude Code stopped unexpectedly on the signal %v.", status.Signal()), false
	}
	return fmt.Sprintf("Claude Code stopped unexpectedly with exit code %d.", p.state.ExitCode()), false
}
