package e2e

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/api"
)

const serviceWait = 10 * time.Second

type runningService struct {
	cmd    *exec.Cmd
	mu     sync.Mutex
	stderr bytes.Buffer
	done   chan struct{}
	code   int
}

func (r *runningService) Write(p []byte) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.stderr.Write(p)
}

func (r *runningService) Stderr() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.stderr.String()
}

func (e *serviceEnv) ServiceFolder() string {
	return filepath.Join(e.Home, "Library", "Application Support", "Chorale")
}

func (e *serviceEnv) LogFolder() string {
	return filepath.Join(e.Home, "Library", "Logs", "Chorale")
}

func (e *serviceEnv) LogPath() string {
	return filepath.Join(e.LogFolder(), "serve.log")
}

func (e *serviceEnv) agentScript(t *testing.T) string {
	t.Helper()
	var fields map[string]json.RawMessage
	if err := json.Unmarshal([]byte(e.Script), &fields); err != nil {
		t.Fatalf("the fake agent's script %s is not a JSON object: %v", e.Script, err)
	}
	record, err := json.Marshal(e.Record)
	if err != nil {
		t.Fatalf("encoding the record folder: %v", err)
	}
	fields["record"] = record
	data, err := json.Marshal(fields)
	if err != nil {
		t.Fatalf("encoding the fake agent's script: %v", err)
	}
	path := filepath.Join(t.TempDir(), "script.json")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatalf("writing %s: %v", path, err)
	}
	return path
}

// LaunchService starts chorale serve without waiting for it to listen.
func (e *serviceEnv) LaunchService(t *testing.T) *runningService {
	t.Helper()
	cmd := exec.Command(chorale, "serve",
		"--adapter", fakeAgent,
		"--adapter-arg", e.agentScript(t),
		"--claude", e.Claude.Path(),
	)
	cmd.Env = append([]string{"HOME=" + e.Home, "PATH=" + os.Getenv("PATH")}, e.Env...)
	r := &runningService{cmd: cmd, done: make(chan struct{})}
	cmd.Stderr = r
	if err := cmd.Start(); err != nil {
		t.Fatalf("starting chorale serve: %v", err)
	}
	go func() {
		err := cmd.Wait()
		r.code = 0
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			r.code = exit.ExitCode()
		} else if err != nil {
			r.code = -1
		}
		close(r.done)
	}()
	t.Cleanup(func() { r.terminate(t) })
	return r
}

// StartService starts chorale serve and waits until a client can reach it.
func (e *serviceEnv) StartService(t *testing.T) *runningService {
	t.Helper()
	r := e.LaunchService(t)
	e.WaitUntilReachable(t, r)
	return r
}

func (e *serviceEnv) WaitUntilReachable(t *testing.T, r *runningService) {
	t.Helper()
	deadline := time.Now().Add(serviceWait)
	for {
		select {
		case <-r.done:
			t.Fatalf("chorale serve exited with status %d before it could be reached: %s", r.code, r.Stderr())
		default:
		}
		if e.reachable() {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("chorale serve could not be reached within %v: %s", serviceWait, r.Stderr())
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func (e *serviceEnv) reachable() bool {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	c, err := api.Dial(ctx, e.SocketPath())
	if err != nil {
		return false
	}
	defer func() { _ = c.Close() }() // a probe connection
	var status map[string]any
	return c.Call(ctx, "service.status", nil, &status) == nil
}

// Connect opens a client connection to the running service.
func (e *serviceEnv) Connect(t *testing.T) *api.Client {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), serviceWait)
	defer cancel()
	c, err := api.Dial(ctx, e.SocketPath())
	if err != nil {
		t.Fatalf("connecting to %s: %v", e.SocketPath(), err)
	}
	t.Cleanup(func() { _ = c.Close() }) // closing a test client
	return c
}

// UnixHTTPClient is an HTTP client whose every request goes to the service's socket.
func (e *serviceEnv) UnixHTTPClient() *http.Client {
	return &http.Client{Transport: &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			var d net.Dialer
			return d.DialContext(ctx, "unix", e.SocketPath())
		},
	}}
}

// Wait waits for the service to exit and returns its exit status.
func (r *runningService) Wait(t *testing.T) int {
	t.Helper()
	select {
	case <-r.done:
		return r.code
	case <-time.After(serviceWait):
		t.Fatalf("chorale serve still running after %v", serviceWait)
		return 0
	}
}

func (r *runningService) Exited() bool {
	select {
	case <-r.done:
		return true
	default:
		return false
	}
}

func (r *runningService) Kill(t *testing.T) {
	t.Helper()
	if err := r.cmd.Process.Signal(syscall.SIGKILL); err != nil {
		t.Fatalf("killing chorale serve: %v", err)
	}
	<-r.done
}

func (r *runningService) terminate(t *testing.T) {
	t.Helper()
	if r.Exited() {
		return
	}
	_ = r.cmd.Process.Signal(syscall.SIGTERM) // the service may be exiting already
	select {
	case <-r.done:
	case <-time.After(serviceWait):
		_ = r.cmd.Process.Kill() // it ignored SIGTERM
		<-r.done
		t.Errorf("chorale serve ignored SIGTERM for %v", serviceWait)
	}
}
