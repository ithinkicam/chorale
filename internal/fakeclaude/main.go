// Command fakeclaude is a test double for the claude CLI.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type recordedCall struct {
	Args []string          `json:"args"`
	Dir  string            `json:"dir"`
	Env  map[string]string `json:"env"`
}

type authStatus struct {
	LoggedIn *bool `json:"loggedIn"`
}

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr *os.File) int {
	env := readEnv()

	exe, err := os.Executable()
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "fakeclaude: locating executable: %v\n", err)
		return 2
	}
	root, err := os.OpenRoot(filepath.Dir(exe))
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "fakeclaude: opening directory: %v\n", err)
		return 2
	}
	defer func() { _ = root.Close() }() // read-only directory handle

	if err := recordCall(root, args, env); err != nil {
		_, _ = fmt.Fprintf(stderr, "fakeclaude: recording call: %v\n", err)
		return 2
	}

	switch {
	case len(args) == 1 && args[0] == "--version":
		data, err := root.ReadFile("version.txt")
		if err != nil {
			_, _ = fmt.Fprintf(stderr, "fakeclaude: reading version: %v\n", err)
			return 2
		}
		_, _ = fmt.Fprintf(stdout, "%s\n", strings.TrimRight(string(data), "\r\n"))
		return 0

	case len(args) >= 2 && args[0] == "auth" && args[1] == "status":
		if err := pause(root, "auth_status_delay.txt"); err != nil {
			_, _ = fmt.Fprintf(stderr, "fakeclaude: reading the delay: %v\n", err)
			return 2
		}
		data, err := root.ReadFile("auth_status.json")
		if err != nil {
			_, _ = fmt.Fprintf(stderr, "fakeclaude: reading auth status: %v\n", err)
			return 2
		}
		_, _ = fmt.Fprintf(stdout, "%s\n", strings.TrimRight(string(data), "\r\n"))
		var status authStatus
		if json.Unmarshal(data, &status) == nil && status.LoggedIn != nil && !*status.LoggedIn {
			return 1
		}
		return 0

	default:
		_, _ = fmt.Fprintf(stderr, "fakeclaude: unexpected arguments %v\n", args)
		return 2
	}
}

func pause(root *os.Root, name string) error {
	data, err := root.ReadFile(name)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	delay, err := time.ParseDuration(strings.TrimSpace(string(data)))
	if err != nil {
		return err
	}
	time.Sleep(delay)
	return nil
}

func readEnv() map[string]string {
	env := make(map[string]string)
	for _, entry := range os.Environ() {
		if k, v, ok := strings.Cut(entry, "="); ok {
			env[k] = v
		}
	}
	return env
}

func recordCall(root *os.Root, args []string, env map[string]string) error {
	envData, err := json.Marshal(env)
	if err != nil {
		return err
	}
	if err := root.WriteFile("env.json", append(envData, '\n'), 0o600); err != nil {
		return err
	}

	cwd, err := os.Getwd()
	if err != nil {
		return err
	}
	callData, err := json.Marshal(recordedCall{
		Args: args,
		Dir:  cwd,
		Env:  env,
	})
	if err != nil {
		return err
	}

	f, err := root.OpenFile("calls.jsonl", os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	_, writeErr := f.Write(append(callData, '\n'))
	closeErr := f.Close()
	if writeErr != nil {
		return writeErr
	}
	return closeErr
}
