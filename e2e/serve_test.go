package e2e

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/ithinkicam/chorale/internal/api"
)

const lockedMessage = "Another Chorale service is already running."

type status struct {
	Version string `json:"version"`
	API     int    `json:"api"`
}

func callStatus(t *testing.T, c *api.Client) status {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), serviceWait)
	defer cancel()
	var s status
	if err := c.Call(ctx, "service.status", nil, &s); err != nil {
		t.Fatalf("service.status returned %v, want a result", err)
	}
	return s
}

func assertMode(t *testing.T, path string, want os.FileMode) {
	t.Helper()
	info, err := os.Lstat(path)
	if err != nil {
		t.Fatalf("reading %s: %v", path, err)
	}
	if got := info.Mode().Perm(); got != want {
		t.Errorf("%s has permissions %v, want %v", path, got, want)
	}
}

func assertRemoteError(t *testing.T, err error, code int, mentions string) {
	t.Helper()
	var remote *api.Error
	if !errors.As(err, &remote) {
		t.Fatalf("the call returned %v, want an error with code %d", err, code)
	}
	if remote.Code != code {
		t.Errorf("the error code is %d (%s), want %d", remote.Code, remote.Message, code)
	}
	if !strings.Contains(remote.Message, mentions) {
		t.Errorf("the error message %q doesn't mention %q", remote.Message, mentions)
	}
}

func TestTheServiceListensOnItsSocket(t *testing.T) {
	env := newServiceEnv(t)
	if _, err := os.Stat(filepath.Join(env.Home, "Library")); !os.IsNotExist(err) {
		t.Fatalf("HOME already has a Library folder: %v", err)
	}
	env.StartService(t)

	assertMode(t, env.ServiceFolder(), 0o700)
	info, err := os.Lstat(env.SocketPath())
	if err != nil {
		t.Fatalf("reading %s: %v", env.SocketPath(), err)
	}
	if info.Mode()&os.ModeSocket == 0 {
		t.Errorf("%s is %v, want a socket", env.SocketPath(), info.Mode())
	}
	assertMode(t, env.SocketPath(), 0o600)
	assertMode(t, env.LogFolder(), 0o700)
	assertMode(t, env.LogPath(), 0o600)
	if got := callStatus(t, env.Connect(t)); got.Version != testVersion {
		t.Errorf("service.status gave the version %q, want %q", got.Version, testVersion)
	}
}

func TestAnExistingFolderIsMadePrivate(t *testing.T) {
	env := newServiceEnv(t)
	for _, dir := range []string{env.ServiceFolder(), env.LogFolder()} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("creating %s: %v", dir, err)
		}
		if err := os.Chmod(dir, 0o755); err != nil {
			t.Fatalf("setting %s to 0755: %v", dir, err)
		}
	}
	if err := os.WriteFile(env.LogPath(), nil, 0o644); err != nil {
		t.Fatalf("creating %s: %v", env.LogPath(), err)
	}
	if err := os.Chmod(env.LogPath(), 0o644); err != nil {
		t.Fatalf("setting %s to 0644: %v", env.LogPath(), err)
	}

	env.StartService(t)

	assertMode(t, env.ServiceFolder(), 0o700)
	assertMode(t, env.LogFolder(), 0o700)
	assertMode(t, env.LogPath(), 0o600)
}

func TestASocketPathThatIsTooLong(t *testing.T) {
	env := newServiceEnv(t)
	suffix := len(env.SocketPath()) - len(env.Home)
	pad := maxSocketPathBytes + 1 - suffix - len(env.Home) - 1
	if pad < 1 {
		t.Fatalf("the temporary HOME %s is already too long to pad", env.Home)
	}
	env.Home = filepath.Join(env.Home, strings.Repeat("h", pad))
	if err := os.MkdirAll(env.Home, 0o700); err != nil {
		t.Fatalf("creating %s: %v", env.Home, err)
	}
	if got := len(env.SocketPath()); got != maxSocketPathBytes+1 {
		t.Fatalf("the socket path is %d bytes, want %d", got, maxSocketPathBytes+1)
	}

	r := env.LaunchService(t)
	if code := r.Wait(t); code != 1 {
		t.Errorf("chorale serve exited with status %d, want 1", code)
	}
	stderr := r.Stderr()
	for _, want := range []string{"too long", env.SocketPath()} {
		if !strings.Contains(stderr, want) {
			t.Errorf("standard error is %q, want it to include %q", stderr, want)
		}
	}
}

func TestThePeersIdentityIsReadOnThisPlatform(t *testing.T) {
	env := newServiceEnv(t)
	env.StartService(t)

	callStatus(t, env.Connect(t))

	want := fmt.Sprintf("process %d", os.Getpid())
	deadline := time.Now().Add(serviceWait)
	for {
		data, err := os.ReadFile(env.LogPath())
		if err != nil {
			t.Fatalf("reading %s: %v", env.LogPath(), err)
		}
		if strings.Contains(string(data), want) {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("the service log never mentioned %q: %s", want, data)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestASecondServiceIsRefused(t *testing.T) {
	env := newServiceEnv(t)
	env.StartService(t)

	second := env.LaunchService(t)
	if code := second.Wait(t); code != 1 {
		t.Errorf("the second chorale serve exited with status %d, want 1", code)
	}
	if stderr := second.Stderr(); !strings.Contains(stderr, lockedMessage) {
		t.Errorf("the second service's standard error is %q, want it to say %q", stderr, lockedMessage)
	}
	if got := callStatus(t, env.Connect(t)); got.Version != testVersion {
		t.Errorf("the first service gave the version %q, want %q", got.Version, testVersion)
	}
}

func TestAStaleSocketIsReplaced(t *testing.T) {
	env := newServiceEnv(t)
	env.StartService(t).Kill(t)
	if _, err := os.Lstat(env.SocketPath()); err != nil {
		t.Fatalf("the killed service left no socket behind: %v", err)
	}

	env.StartService(t)

	info, err := os.Lstat(env.SocketPath())
	if err != nil || info.Mode()&os.ModeSocket == 0 {
		t.Fatalf("serve.sock is %v (%v), want a socket", info, err)
	}
	if got := callStatus(t, env.Connect(t)); got.Version != testVersion {
		t.Errorf("service.status gave the version %q, want %q", got.Version, testVersion)
	}
}

func TestTwoServicesStartedAtOnce(t *testing.T) {
	env := newServiceEnv(t)
	first, second := env.LaunchService(t), env.LaunchService(t)

	var refused, running *runningService
	select {
	case <-first.done:
		refused, running = first, second
	case <-second.done:
		refused, running = second, first
	case <-time.After(serviceWait):
		t.Fatalf("neither service exited within %v", serviceWait)
	}
	if refused.code != 1 {
		t.Errorf("the refused service exited with status %d, want 1: %s", refused.code, refused.Stderr())
	}
	if stderr := refused.Stderr(); !strings.Contains(stderr, lockedMessage) {
		t.Errorf("the refused service's standard error is %q, want it to say %q", stderr, lockedMessage)
	}
	env.WaitUntilReachable(t, running)
	if got := callStatus(t, env.Connect(t)); got.Version != testVersion {
		t.Errorf("service.status gave the version %q, want %q", got.Version, testVersion)
	}
	if running.Exited() {
		t.Errorf("both services exited, want one still running")
	}
}

func TestAskingForTheServicesStatus(t *testing.T) {
	env := newServiceEnv(t)
	env.StartService(t)

	got := callStatus(t, env.Connect(t))
	if got.Version != testVersion || got.API != 1 {
		t.Errorf("service.status returned %+v, want version %q and api 1", got, testVersion)
	}
}

func TestAnotherPathIsRefused(t *testing.T) {
	env := newServiceEnv(t)
	env.StartService(t)

	ctx, cancel := context.WithTimeout(context.Background(), serviceWait)
	defer cancel()
	conn, resp, err := websocket.Dial(ctx, "ws://chorale/v2", &websocket.DialOptions{HTTPClient: env.UnixHTTPClient()})
	if resp != nil && resp.Body != nil {
		defer func() { _ = resp.Body.Close() }() // the refusal's body is never read
	}
	if err == nil {
		_ = conn.CloseNow() // the test fails below
		t.Fatal("opening a WebSocket at /v2 succeeded, want it refused")
	}
	if resp == nil {
		t.Fatalf("opening a WebSocket at /v2 failed with %v and no response, want HTTP 404", err)
	}
	if resp.StatusCode != http.StatusNotFound {
		t.Errorf("the service answered /v2 with HTTP %d, want 404", resp.StatusCode)
	}
}

func TestAnUnknownMethod(t *testing.T) {
	env := newServiceEnv(t)
	env.StartService(t)
	c := env.Connect(t)

	ctx, cancel := context.WithTimeout(context.Background(), serviceWait)
	defer cancel()
	err := c.Call(ctx, "session.delete", map[string]string{"session": "s-1"}, nil)
	assertRemoteError(t, err, -32601, "session.delete")
}

func TestAMissingParameter(t *testing.T) {
	env := newServiceEnv(t)
	env.StartService(t)
	c := env.Connect(t)

	ctx, cancel := context.WithTimeout(context.Background(), serviceWait)
	defer cancel()
	err := c.Call(ctx, "session.prompt", map[string]string{"text": "Hello"}, nil)
	assertRemoteError(t, err, -32602, "session")
}
