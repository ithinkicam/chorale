package main

import (
	"bytes"
	"strings"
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
