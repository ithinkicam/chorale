package launchd_test

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/charmbracelet/x/exp/golden"

	"github.com/ithinkicam/chorale/internal/launchd"
)

// RequireGolden compares got with the test's golden file in testdata.
func RequireGolden(t *testing.T, got []byte) {
	t.Helper()
	golden.RequireEqual(t, got)
}

const adapterName = "claude-agent-acp"

func fixedAgent() launchd.Agent {
	return launchd.Agent{
		Home:    "/Users/test",
		Adapter: "/Volumes/Drive 2/Dev/chorale/adapters/claude-agent-acp/node_modules/.bin/claude-agent-acp",
		Claude:  "/Users/test/.local/bin/claude",
		Node:    "/Users/test/.local/share/node/bin/node",
		Lang:    "en_GB.UTF-8",
	}
}

func TestThePropertyListMatchesItsGoldenFile(t *testing.T) {
	got := string(fixedAgent().PropertyList())
	for _, want := range []string{
		"<string>com.github.ithinkicam.chorale</string>",
		"<string>/Users/test/Library/Application Support/Chorale/bin/chorale</string>",
		"<string>/Users/test/Library/Application Support/Chorale/adapters/claude-agent-acp/node_modules/.bin/claude-agent-acp</string>",
		"<string>/Users/test/Library/Logs/Chorale/serve.log</string>",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("the property list is\n%s\nwant it to hold %s", got, want)
		}
	}
	RequireGolden(t, []byte(got))
}

func executable(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatalf("creating %s: %v", filepath.Dir(path), err)
	}
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"), 0o700); err != nil {
		t.Fatalf("writing %s: %v", path, err)
	}
}

func shellWithCmux(t *testing.T, withNode bool) (home, nodeDir string) {
	t.Helper()
	home = t.TempDir()
	cmux := filepath.Join(t.TempDir(), "cmux.app", "Contents", "Resources", "bin")
	executable(t, filepath.Join(cmux, "claude"))
	nodeDir = filepath.Join(t.TempDir(), "node", "bin")
	if withNode {
		executable(t, filepath.Join(nodeDir, "node"))
	}
	t.Setenv("PATH", strings.Join([]string{cmux, nodeDir, "~/.local/bin", "/usr/bin"}, ":"))
	return home, nodeDir
}

var systemFolders = []string{"/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"}

func assertCleanPath(t *testing.T, a launchd.Agent) {
	t.Helper()
	for _, dir := range strings.Split(a.Path(), ":") {
		if strings.Contains(dir, "cmux") || strings.Contains(dir, "~") {
			t.Errorf("PATH is %s, want no cmux folder and no ~", a.Path())
		}
	}
	if list := string(a.PropertyList()); strings.Contains(list, "~") || strings.Contains(list, "cmux") {
		t.Errorf("the property list is\n%s\nwant no ~ and no cmux folder", list)
	}
}

func TestThePathHoldsNodeAndNoCmuxFolderOrTilde(t *testing.T) {
	home, nodeDir := shellWithCmux(t, true)

	a := launchd.NewAgent(home, "/opt/a/claude-agent-acp", "/opt/c/claude")

	if a.Node != filepath.Join(nodeDir, "node") {
		t.Errorf("node is %q, want %q", a.Node, filepath.Join(nodeDir, "node"))
	}
	want := strings.Join(append([]string{nodeDir, filepath.Join(home, ".local", "bin")}, systemFolders...), ":")
	if a.Path() != want {
		t.Errorf("PATH is %s, want %s", a.Path(), want)
	}
	assertCleanPath(t, a)
}

func TestThePathWithoutNodeStillExpandsLocalBin(t *testing.T) {
	home, _ := shellWithCmux(t, false)

	a := launchd.NewAgent(home, "/opt/a/claude-agent-acp", "/opt/c/claude")

	if a.Node != "" {
		t.Errorf("node is %q, want none", a.Node)
	}
	want := strings.Join(append([]string{filepath.Join(home, ".local", "bin")}, systemFolders...), ":")
	if a.Path() != want {
		t.Errorf("PATH is %s, want %s", a.Path(), want)
	}
	assertCleanPath(t, a)
}

func TestThePathHoldsEachFolderOnce(t *testing.T) {
	a := launchd.Agent{Home: "/Users/test", Node: "/opt/homebrew/bin/node"}

	want := strings.Join(append([]string{"/opt/homebrew/bin", "/Users/test/.local/bin"}, systemFolders[1:]...), ":")
	if a.Path() != want {
		t.Errorf("PATH is %s, want %s", a.Path(), want)
	}
}

func TestLangFallsBackToEnglishUTF8(t *testing.T) {
	t.Setenv("LANG", "")
	if err := os.Unsetenv("LANG"); err != nil {
		t.Fatalf("unsetting LANG: %v", err)
	}
	if got := launchd.NewAgent(t.TempDir(), "/opt/a/x", "/opt/c/claude").Lang; got != "en_US.UTF-8" {
		t.Errorf("with no LANG, LANG is %q, want en_US.UTF-8", got)
	}
	t.Setenv("LANG", "fr_FR.UTF-8")
	if got := launchd.NewAgent(t.TempDir(), "/opt/a/x", "/opt/c/claude").Lang; got != "fr_FR.UTF-8" {
		t.Errorf("with LANG fr_FR.UTF-8, LANG is %q, want it kept", got)
	}
}

func TestTheCopiedAdapterPathFollowsTheAdapterFlag(t *testing.T) {
	service := "/Users/test/Library/Application Support/Chorale"
	for _, tt := range []struct{ adapter, want string }{
		{"/repo/adapters/claude-agent-acp/node_modules/.bin/claude-agent-acp", service + "/adapters/claude-agent-acp/node_modules/.bin/claude-agent-acp"},
		{"/opt/a/claude-agent-acp", service + "/adapters/claude-agent-acp/claude-agent-acp"},
		{"/opt/a/acp-wrapper", service + "/adapters/claude-agent-acp/acp-wrapper"},
	} {
		a := launchd.Agent{Home: "/Users/test", Adapter: tt.adapter}
		if got := a.CopiedAdapter(); got != tt.want {
			t.Errorf("for --adapter %s the copied adapter is %s, want %s", tt.adapter, got, tt.want)
		}
	}
}

func writeFile(t *testing.T, path, content string, mode os.FileMode) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatalf("creating %s: %v", filepath.Dir(path), err)
	}
	if err := os.WriteFile(path, []byte(content), mode); err != nil {
		t.Fatalf("writing %s: %v", path, err)
	}
	if err := os.Chmod(path, mode); err != nil {
		t.Fatalf("setting %s to %v: %v", path, mode, err)
	}
}

func symlink(t *testing.T, target, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatalf("creating %s: %v", filepath.Dir(path), err)
	}
	if err := os.Symlink(target, path); err != nil {
		t.Fatalf("linking %s to %s: %v", path, target, err)
	}
}

const linkTarget = "../@agentclientprotocol/claude-agent-acp/dist/index.js"

func adapterTree(t *testing.T) (root, adapter string) {
	t.Helper()
	root = filepath.Join(t.TempDir(), "claude-agent-acp")
	writeFile(t, filepath.Join(root, "package.json"), `{"name": "adapters"}`, 0o644)
	writeFile(t, filepath.Join(root, "node_modules", "@agentclientprotocol", "claude-agent-acp", "dist", "index.js"), "#!/usr/bin/env node\n", 0o755)
	adapter = filepath.Join(root, "node_modules", ".bin", adapterName)
	symlink(t, linkTarget, adapter)
	return root, adapter
}

func assertFile(t *testing.T, path, content string, mode os.FileMode) {
	t.Helper()
	info, err := os.Lstat(path)
	if err != nil {
		t.Fatalf("reading %s: %v", path, err)
	}
	if !info.Mode().IsRegular() || info.Mode().Perm() != mode {
		t.Errorf("%s is %v, want a regular file with %v", path, info.Mode(), mode)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("reading %s: %v", path, err)
	}
	if string(data) != content {
		t.Errorf("%s holds %q, want %q", path, data, content)
	}
}

func assertCopiedTree(t *testing.T, dest string) {
	t.Helper()
	assertFile(t, filepath.Join(dest, "package.json"), `{"name": "adapters"}`, 0o644)
	assertFile(t, filepath.Join(dest, "node_modules", "@agentclientprotocol", "claude-agent-acp", "dist", "index.js"), "#!/usr/bin/env node\n", 0o755)
	link := filepath.Join(dest, "node_modules", ".bin", adapterName)
	if got, err := os.Readlink(link); err != nil || got != linkTarget {
		t.Errorf("%s links to %q (%v), want %q", link, got, err, linkTarget)
	}
	if data, err := os.ReadFile(link); err != nil || string(data) != "#!/usr/bin/env node\n" {
		t.Errorf("reading through %s gave %q (%v), want the adapter's script", link, data, err)
	}
	for _, dir := range []string{dest, filepath.Join(dest, "node_modules"), filepath.Join(dest, "node_modules", ".bin")} {
		info, err := os.Stat(dir)
		if err != nil {
			t.Fatalf("reading %s: %v", dir, err)
		}
		if info.Mode().Perm() != 0o700 {
			t.Errorf("%s has permissions %v, want 0700", dir, info.Mode().Perm())
		}
	}
}

func entries(t *testing.T, dir string) []string {
	t.Helper()
	list, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("reading %s: %v", dir, err)
	}
	var names []string
	for _, e := range list {
		names = append(names, e.Name())
	}
	return names
}

func TestCopyingAnAdapterTreeKeepsItsLinksAndDropsStaleFiles(t *testing.T) {
	root, _ := adapterTree(t)
	dest := filepath.Join(t.TempDir(), "adapters", "claude-agent-acp")

	if err := launchd.CopyTree(root, dest); err != nil {
		t.Fatalf("the first copy returned %v", err)
	}
	assertCopiedTree(t, dest)

	writeFile(t, filepath.Join(dest, "node_modules", "stale.js"), "old", 0o644)
	if err := launchd.CopyTree(root, dest); err != nil {
		t.Fatalf("the second copy returned %v", err)
	}
	assertCopiedTree(t, dest)
	if _, err := os.Lstat(filepath.Join(dest, "node_modules", "stale.js")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("after copying again the stale file is still there: %v", err)
	}
	if got := entries(t, filepath.Dir(dest)); !slices.Equal(got, []string{"claude-agent-acp"}) {
		t.Errorf("the adapters folder holds %q, want only claude-agent-acp", got)
	}
}

func TestALinkOutOfTheAdapterTreeIsRefused(t *testing.T) {
	outside := filepath.Join(t.TempDir(), "secret")
	writeFile(t, outside, "secret", 0o600)
	for _, tt := range []struct{ name, target string }{
		{"escaping", "../../../secret"},
		{"absolute", outside},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root, _ := adapterTree(t)
			dest := filepath.Join(t.TempDir(), "adapters", "claude-agent-acp")
			if err := launchd.CopyTree(root, dest); err != nil {
				t.Fatalf("the first copy returned %v", err)
			}
			symlink(t, tt.target, filepath.Join(root, "node_modules", "bad"))

			if err := launchd.CopyTree(root, dest); err == nil {
				t.Errorf("copying a tree with a link to %s returned nil, want an error", tt.target)
			}
			assertCopiedTree(t, dest)
			if got := entries(t, filepath.Dir(dest)); !slices.Equal(got, []string{"claude-agent-acp"}) {
				t.Errorf("the adapters folder holds %q, want the earlier copy only", got)
			}
		})
	}
}

func TestCopyingAStandaloneAdapterFollowsItsLink(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "real-adapter")
	writeFile(t, target, "#!/bin/sh\necho adapter\n", 0o755)
	adapter := filepath.Join(dir, adapterName)
	symlink(t, target, adapter)
	dest := filepath.Join(t.TempDir(), "adapters", "claude-agent-acp", adapterName)
	if err := os.MkdirAll(filepath.Dir(dest), 0o700); err != nil {
		t.Fatalf("creating %s: %v", filepath.Dir(dest), err)
	}

	if err := launchd.CopyFile(adapter, dest); err != nil {
		t.Fatalf("copying %s returned %v", adapter, err)
	}

	assertFile(t, dest, "#!/bin/sh\necho adapter\n", 0o755)
	if got := entries(t, filepath.Dir(dest)); !slices.Equal(got, []string{adapterName}) {
		t.Errorf("the folder holds %q, want only %s", got, adapterName)
	}
}

type runner struct {
	commands []string
	loaded   bool
}

func (r *runner) run(args ...string) error {
	r.commands = append(r.commands, strings.Join(args, " "))
	if args[0] == "print" && !r.loaded {
		return errors.New("could not find service")
	}
	return nil
}

func installable(t *testing.T) (launchd.Agent, string) {
	t.Helper()
	_, adapter := adapterTree(t)
	exe := filepath.Join(t.TempDir(), "chorale")
	writeFile(t, exe, "chorale binary", 0o755)
	return launchd.Agent{
		Home:    t.TempDir(),
		Adapter: adapter,
		Claude:  "/opt/c/claude",
		Node:    "/opt/n/bin/node",
		Lang:    "en_US.UTF-8",
	}, exe
}

func domain() string { return fmt.Sprintf("gui/%d", os.Getuid()) }

func TestInstallCopiesPreparesTheLogAndWritesTheAgent(t *testing.T) {
	a, exe := installable(t)
	r := &runner{}

	if err := launchd.Install(a, exe, r.run); err != nil {
		t.Fatalf("Install returned %v", err)
	}

	logs := filepath.Join(a.Home, "Library", "Logs", "Chorale")
	if info, err := os.Stat(logs); err != nil || info.Mode().Perm() != 0o700 {
		t.Errorf("%s is %v (%v), want a folder with 0700", logs, info, err)
	}
	assertFile(t, filepath.Join(logs, "serve.log"), "", 0o600)
	service := filepath.Join(a.Home, "Library", "Application Support", "Chorale")
	assertFile(t, filepath.Join(service, "bin", "chorale"), "chorale binary", 0o755)
	assertCopiedTree(t, filepath.Join(service, "adapters", "claude-agent-acp"))
	if a.CopiedAdapter() != filepath.Join(service, "adapters", "claude-agent-acp", "node_modules", ".bin", adapterName) {
		t.Errorf("the copied adapter is %s, want it under %s", a.CopiedAdapter(), service)
	}
	file := filepath.Join(a.Home, "Library", "LaunchAgents", "com.github.ithinkicam.chorale.plist")
	if file != launchd.File(a.Home) {
		t.Errorf("the launch agent's file is %s, want %s", launchd.File(a.Home), file)
	}
	assertFile(t, file, string(a.PropertyList()), 0o644)
}

func TestInstallUnloadsALoadedAgentBeforeLoadingIt(t *testing.T) {
	for _, tt := range []struct {
		name   string
		loaded bool
		want   []string
	}{
		{"loaded", true, []string{"bootout"}},
		{"not loaded", false, nil},
	} {
		t.Run(tt.name, func(t *testing.T) {
			a, exe := installable(t)
			r := &runner{loaded: tt.loaded}

			if err := launchd.Install(a, exe, r.run); err != nil {
				t.Fatalf("Install returned %v", err)
			}

			service := domain() + "/com.github.ithinkicam.chorale"
			want := []string{"print " + service}
			if tt.loaded {
				want = append(want, "bootout "+service)
			}
			want = append(want, "bootstrap "+domain()+" "+launchd.File(a.Home))
			if !slices.Equal(r.commands, want) {
				t.Errorf("launchctl ran %q, want %q", r.commands, want)
			}
		})
	}
}

func TestInstallWithoutNodeFailsAndChangesNothing(t *testing.T) {
	a, exe := installable(t)
	a.Node = ""
	r := &runner{}

	err := launchd.Install(a, exe, r.run)

	if err == nil || !strings.Contains(err.Error(), "node") {
		t.Errorf("Install without node returned %v, want an error naming node", err)
	}
	if len(r.commands) != 0 {
		t.Errorf("launchctl ran %q, want nothing", r.commands)
	}
	if got := entries(t, a.Home); len(got) != 0 {
		t.Errorf("HOME holds %q, want nothing", got)
	}
}

func TestUninstallUnloadsTheAgentAndRemovesOnlyItsFile(t *testing.T) {
	home := t.TempDir()
	writeFile(t, launchd.File(home), "<plist/>", 0o644)
	transcript := filepath.Join(home, "Library", "Application Support", "Chorale", "sessions", "s-1", "transcript.jsonl")
	writeFile(t, transcript, "{}\n", 0o600)
	r := &runner{loaded: true}

	if err := launchd.Uninstall(home, r.run); err != nil {
		t.Fatalf("Uninstall returned %v", err)
	}

	service := domain() + "/com.github.ithinkicam.chorale"
	if want := []string{"print " + service, "bootout " + service}; !slices.Equal(r.commands, want) {
		t.Errorf("launchctl ran %q, want %q", r.commands, want)
	}
	if _, err := os.Lstat(launchd.File(home)); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the launch agent's file is still there: %v", err)
	}
	assertFile(t, transcript, "{}\n", 0o600)
}

func TestUninstallingAnAgentThatIsNotLoadedRemovesItsFile(t *testing.T) {
	home := t.TempDir()
	writeFile(t, launchd.File(home), "<plist/>", 0o644)
	r := &runner{}

	if err := launchd.Uninstall(home, r.run); err != nil {
		t.Fatalf("Uninstall returned %v", err)
	}

	if want := []string{"print " + domain() + "/com.github.ithinkicam.chorale"}; !slices.Equal(r.commands, want) {
		t.Errorf("launchctl ran %q, want %q", r.commands, want)
	}
	if _, err := os.Lstat(launchd.File(home)); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the launch agent's file is still there: %v", err)
	}
}

func TestThePathNamesNodesFolderOnceWhenItIsLocalBin(t *testing.T) {
	home := t.TempDir()
	local := filepath.Join(home, ".local", "bin")
	a := launchd.Agent{Home: home, Node: filepath.Join(local, "node")}

	want := strings.Join(append([]string{local}, systemFolders...), ":")
	if a.Path() != want {
		t.Errorf("PATH is %s, want %s", a.Path(), want)
	}
}
