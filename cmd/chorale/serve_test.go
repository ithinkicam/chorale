package main

import (
	"bytes"
	"errors"
	"io"
	"log"
	"os"
	"strings"
	"syscall"
	"testing"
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
