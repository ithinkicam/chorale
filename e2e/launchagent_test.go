package e2e

import (
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const agentLabel = "com.github.ithinkicam.chorale"

type commandResult struct {
	stdout, stderr string
	code           int
}

func fakeLaunchctl(t *testing.T) (dir, record string) {
	t.Helper()
	dir = t.TempDir()
	record = filepath.Join(t.TempDir(), "launchctl-ran")
	script := fmt.Sprintf("#!/bin/sh\necho \"$@\" >> '%s'\n", record)
	if err := os.WriteFile(filepath.Join(dir, "launchctl"), []byte(script), 0o700); err != nil {
		t.Fatalf("writing the fake launchctl: %v", err)
	}
	return dir, record
}

func runChorale(t *testing.T, home string, args ...string) commandResult {
	t.Helper()
	launchctl, record := fakeLaunchctl(t)
	ctx, cancel := context.WithTimeout(context.Background(), serviceWait)
	defer cancel()
	cmd := exec.CommandContext(ctx, chorale, args...)
	cmd.Env = []string{"HOME=" + home, "PATH=" + launchctl + ":" + os.Getenv("PATH")}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	result := commandResult{stdout: stdout.String(), stderr: stderr.String()}
	var exit *exec.ExitError
	switch {
	case errors.As(err, &exit):
		result.code = exit.ExitCode()
	case err != nil:
		t.Fatalf("running chorale %q: %v", args, err)
	}
	if ran, err := os.ReadFile(record); err == nil {
		t.Errorf("chorale %q ran launchctl %s, want it never run", args, ran)
	}
	return result
}

func assertNothingUnder(t *testing.T, home string) {
	t.Helper()
	var found []string
	err := filepath.WalkDir(home, func(path string, _ fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if path != home {
			found = append(found, path)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("walking %s: %v", home, err)
	}
	if len(found) > 0 {
		t.Errorf("HOME holds %q, want nothing", found)
	}
}

func decodePlistValue(dec *xml.Decoder, start xml.StartElement) (any, error) {
	switch start.Name.Local {
	case "true", "false":
		return start.Name.Local == "true", dec.Skip()
	case "string", "integer", "key":
		var s string
		err := dec.DecodeElement(&s, &start)
		return s, err
	case "dict":
		dict := map[string]any{}
		var key string
		for {
			tok, err := dec.Token()
			if err != nil {
				return nil, err
			}
			switch tok := tok.(type) {
			case xml.EndElement:
				return dict, nil
			case xml.StartElement:
				value, err := decodePlistValue(dec, tok)
				if err != nil {
					return nil, err
				}
				if tok.Name.Local == "key" {
					key, _ = value.(string)
					continue
				}
				dict[key] = value
			}
		}
	case "array":
		var list []any
		for {
			tok, err := dec.Token()
			if err != nil {
				return nil, err
			}
			switch tok := tok.(type) {
			case xml.EndElement:
				return list, nil
			case xml.StartElement:
				value, err := decodePlistValue(dec, tok)
				if err != nil {
					return nil, err
				}
				list = append(list, value)
			}
		}
	}
	return nil, fmt.Errorf("unexpected element %s", start.Name.Local)
}

func decodePlist(t *testing.T, data string) map[string]any {
	t.Helper()
	dec := xml.NewDecoder(strings.NewReader(data))
	dec.Strict = false
	for {
		tok, err := dec.Token()
		if err != nil {
			t.Fatalf("reading the property list %q: %v", data, err)
		}
		if start, ok := tok.(xml.StartElement); ok && start.Name.Local == "dict" {
			value, err := decodePlistValue(dec, start)
			if err != nil {
				t.Fatalf("reading the property list %q: %v", data, err)
			}
			dict, _ := value.(map[string]any)
			return dict
		}
	}
}

func TestPrintingTheLaunchAgent(t *testing.T) {
	home := t.TempDir()

	got := runChorale(t, home, "service", "install", "--print", "--adapter", "/opt/a/claude-agent-acp", "--claude", "/opt/c/claude")

	if got.code != 0 {
		t.Fatalf("chorale service install --print exited with status %d: %s", got.code, got.stderr)
	}
	list := decodePlist(t, got.stdout)
	service := filepath.Join(home, "Library", "Application Support", "Chorale")
	logPath := filepath.Join(home, "Library", "Logs", "Chorale", "serve.log")
	if list["Label"] != agentLabel {
		t.Errorf("the label is %v, want %s", list["Label"], agentLabel)
	}
	wantArgs := []string{
		filepath.Join(service, "bin", "chorale"), "serve",
		"--adapter", filepath.Join(service, "adapters", "claude-agent-acp", "claude-agent-acp"),
		"--claude", "/opt/c/claude",
	}
	if args := fmt.Sprint(list["ProgramArguments"]); args != fmt.Sprint(wantArgs) {
		t.Errorf("the program arguments are %s, want %s", args, wantArgs)
	}
	if list["RunAtLoad"] != true {
		t.Errorf("RunAtLoad is %v, want true", list["RunAtLoad"])
	}
	if keep, _ := list["KeepAlive"].(map[string]any); len(keep) != 1 || keep["SuccessfulExit"] != false {
		t.Errorf("KeepAlive is %v, want only SuccessfulExit false", list["KeepAlive"])
	}
	for _, key := range []string{"StandardOutPath", "StandardErrorPath"} {
		if list[key] != logPath {
			t.Errorf("%s is %v, want %s", key, list[key], logPath)
		}
	}
	env, _ := list["EnvironmentVariables"].(map[string]any)
	for _, key := range []string{"LANG", "PATH"} {
		value, _ := env[key].(string)
		if value == "" || strings.Contains(value, "~") {
			t.Errorf("%s is %q, want a value with no ~", key, value)
		}
	}
	assertNothingUnder(t, home)
}

func TestAMissingFlag(t *testing.T) {
	home := t.TempDir()

	got := runChorale(t, home, "service", "install", "--print", "--adapter", "/opt/a/claude-agent-acp")

	if got.code != 2 {
		t.Errorf("chorale service install without --claude exited with status %d, want 2", got.code)
	}
	if !strings.Contains(got.stderr, "--claude") {
		t.Errorf("its standard error is %q, want it to name --claude", got.stderr)
	}
	assertNothingUnder(t, home)
}

func TestInstallingWithAHomeThatIsntTheAccountsIsRefused(t *testing.T) {
	home := t.TempDir()

	got := runChorale(t, home, "service", "install", "--adapter", fakeAgent, "--claude", fakeClaude)

	if got.code != 1 {
		t.Errorf("chorale service install with a temporary HOME exited with status %d, want 1", got.code)
	}
	if !strings.Contains(got.stderr, "installs only for the account's own home folder") {
		t.Errorf("its standard error is %q, want it to say it installs only for the account's own home folder", got.stderr)
	}
	assertNothingUnder(t, home)
}

func TestUninstallingWithAHomeThatIsntTheAccountsIsRefused(t *testing.T) {
	home := t.TempDir()
	agentFile := filepath.Join(home, "Library", "LaunchAgents", agentLabel+".plist")
	if err := os.MkdirAll(filepath.Dir(agentFile), 0o700); err != nil {
		t.Fatalf("creating %s: %v", filepath.Dir(agentFile), err)
	}
	if err := os.WriteFile(agentFile, []byte("<plist/>"), 0o600); err != nil {
		t.Fatalf("writing %s: %v", agentFile, err)
	}

	got := runChorale(t, home, "service", "uninstall")

	if got.code != 1 {
		t.Errorf("chorale service uninstall with a temporary HOME exited with status %d, want 1", got.code)
	}
	if !strings.Contains(got.stderr, "uninstalls only for the account's own home folder") {
		t.Errorf("its standard error is %q, want it to say it uninstalls only for the account's own home folder", got.stderr)
	}
	if data, err := os.ReadFile(agentFile); err != nil || string(data) != "<plist/>" {
		t.Errorf("the launch agent's file holds %q (%v), want it unchanged", data, err)
	}
}
