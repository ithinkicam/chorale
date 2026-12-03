package main

import (
	"bytes"
	"errors"
	"io"
	"log"
	"net"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/service"
)

func TestServeNeedsAbsolutePathsForItsCommands(t *testing.T) {
	for _, tt := range []struct {
		args []string
		flag string
	}{
		{[]string{"--claude", "/bin/claude"}, "--adapter"},
		{[]string{"--adapter", "adapter", "--claude", "/bin/claude"}, "--adapter"},
		{[]string{"--adapter", "/bin/adapter"}, "--claude"},
		{[]string{"--adapter", "/bin/adapter", "--claude", "~/.local/bin/claude"}, "--claude"},
	} {
		var stderr bytes.Buffer
		if code := runServe(tt.args, &stderr); code != 2 {
			t.Errorf("serve %q exited with status %d, want 2", tt.args, code)
		}
		if !strings.Contains(stderr.String(), tt.flag) {
			t.Errorf("serve %q said %q, want it to name %s", tt.args, stderr.String(), tt.flag)
		}
	}
}

func TestAFailedAcceptLoopIsAnError(t *testing.T) {
	served := make(chan error, 1)
	served <- errors.New("accept failed")

	err := waitToStop(make(chan os.Signal), served, log.New(io.Discard, "", 0))

	if err == nil || !strings.Contains(err.Error(), "accept failed") {
		t.Errorf("waitToStop returned %v, want the server's error", err)
	}
}

func TestASignalStopsTheServiceWithoutAnError(t *testing.T) {
	signals := make(chan os.Signal, 1)
	signals <- syscall.SIGTERM

	if err := waitToStop(signals, make(chan error), log.New(io.Discard, "", 0)); err != nil {
		t.Errorf("waitToStop returned %v, want nil after SIGTERM", err)
	}
}

func TestAServiceWhoseServerFailsStopsWithItsError(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "serve-")
	if err != nil {
		t.Fatalf("creating a folder short enough for a socket: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) }) // a temporary folder of the test's own
	sock := filepath.Join(dir, "serve.sock")
	ln, err := net.ListenUnix("unix", &net.UnixAddr{Name: sock, Net: "unix"})
	if err != nil {
		t.Fatalf("listening on %s: %v", sock, err)
	}
	if err := ln.Close(); err != nil {
		t.Fatalf("closing the listener: %v", err)
	}
	manager := service.NewManager(service.Config{Dir: dir})
	server := api.NewServer(manager, api.Options{})

	err = serveUntilStopped(server, ln, manager, sock, make(chan os.Signal), log.New(io.Discard, "", 0))

	if err == nil || !strings.Contains(err.Error(), "closed") {
		t.Errorf("serveUntilStopped returned %v, want the server's error", err)
	}
}

func TestAServiceThatCantRemoveItsSocketKeepsTheServersError(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "serve-")
	if err != nil {
		t.Fatalf("creating a folder short enough for a socket: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) }) // a temporary folder of the test's own
	ln, err := net.ListenUnix("unix", &net.UnixAddr{Name: filepath.Join(dir, "serve.sock"), Net: "unix"})
	if err != nil {
		t.Fatalf("listening: %v", err)
	}
	if err := ln.Close(); err != nil {
		t.Fatalf("closing the listener: %v", err)
	}
	stuck := filepath.Join(dir, "stuck")
	if err := os.MkdirAll(filepath.Join(stuck, "inside"), 0o700); err != nil {
		t.Fatalf("creating a folder that can't be removed: %v", err)
	}
	manager := service.NewManager(service.Config{Dir: dir})
	server := api.NewServer(manager, api.Options{})

	err = serveUntilStopped(server, ln, manager, stuck, make(chan os.Signal), log.New(io.Discard, "", 0))

	if err == nil || !strings.Contains(err.Error(), "closed") || !strings.Contains(err.Error(), "stuck") {
		t.Errorf("serveUntilStopped returned %v, want both the server's error and the socket's", err)
	}
}
