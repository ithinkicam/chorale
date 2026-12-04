package service_test

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/service"
)

type trustFixture struct {
	home string
	base string
}

func newTrustFixture(t *testing.T) trustFixture {
	t.Helper()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("resolving the temporary folder: %v", err)
	}
	f := trustFixture{home: filepath.Join(root, "home"), base: filepath.Join(root, "work")}
	for _, dir := range []string{f.home, f.base} {
		if err := os.Mkdir(dir, 0o700); err != nil {
			t.Fatalf("creating %s: %v", dir, err)
		}
	}
	return f
}

func (f trustFixture) dir(t *testing.T, parts ...string) string {
	t.Helper()
	dir := filepath.Join(append([]string{f.base}, parts...)...)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatalf("creating %s: %v", dir, err)
	}
	return dir
}

func (f trustFixture) trust(t *testing.T, projects map[string]bool) {
	t.Helper()
	entries := make(map[string]map[string]any, len(projects))
	for path, accepted := range projects {
		entries[path] = map[string]any{"hasTrustDialogAccepted": accepted, "allowedTools": []string{}}
	}
	data, err := json.Marshal(map[string]any{"numStartups": 12, "projects": entries})
	if err != nil {
		t.Fatalf("encoding .claude.json: %v", err)
	}
	if err := os.WriteFile(filepath.Join(f.home, ".claude.json"), data, 0o600); err != nil {
		t.Fatalf("writing .claude.json: %v", err)
	}
}

func assertTrusted(t *testing.T, home, folder string) {
	t.Helper()
	if err := service.CheckTrust(home, folder); err != nil {
		t.Errorf("CheckTrust(%q) returned %v, want no error", folder, err)
	}
}

func assertUntrusted(t *testing.T, home, folder string) {
	t.Helper()
	err := service.CheckTrust(home, folder)
	var untrusted *service.UntrustedFolderError
	if !errors.As(err, &untrusted) {
		t.Fatalf("CheckTrust(%q) returned %v, want an UntrustedFolderError", folder, err)
	}
	if untrusted.Folder != folder {
		t.Errorf("the error names %q, want %q", untrusted.Folder, folder)
	}
	for _, want := range []string{folder, "Claude Code hasn't trusted", "Open Claude Code there once and trust it"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("CheckTrust(%q) returned %q, want it to say %q", folder, err, want)
		}
	}
}

func TestTrustAllowsAListedFolder(t *testing.T) {
	f := newTrustFixture(t)
	project := f.dir(t, "project")
	f.trust(t, map[string]bool{project: true})

	assertTrusted(t, f.home, project)
}

func TestTrustAllowsAFolderInsideAListedOne(t *testing.T) {
	f := newTrustFixture(t)
	parent := f.dir(t, "parent")
	inner := f.dir(t, "parent", "a", "b")
	f.trust(t, map[string]bool{parent: true})

	assertTrusted(t, f.home, inner)
}

func TestTrustStopsAtAGitDirectoryInsideAListedFolder(t *testing.T) {
	f := newTrustFixture(t)
	parent := f.dir(t, "parent")
	repo := f.dir(t, "parent", "repo")
	f.dir(t, "parent", "repo", ".git")
	f.trust(t, map[string]bool{parent: true})

	assertUntrusted(t, f.home, repo)
}

func TestTrustStopsAtAGitDirectoryAboveTheFolder(t *testing.T) {
	f := newTrustFixture(t)
	parent := f.dir(t, "parent")
	f.dir(t, "parent", "repo", ".git")
	inner := f.dir(t, "parent", "repo", "cmd")
	f.trust(t, map[string]bool{parent: true})

	assertUntrusted(t, f.home, inner)
}

func TestTrustStopsAtAGitWorktreeFileInsideAListedFolder(t *testing.T) {
	f := newTrustFixture(t)
	parent := f.dir(t, "parent")
	worktree := f.dir(t, "parent", "worktree")
	if err := os.WriteFile(filepath.Join(worktree, ".git"), []byte("gitdir: /elsewhere/.git/worktrees/w\n"), 0o600); err != nil {
		t.Fatalf("writing the .git file: %v", err)
	}
	f.trust(t, map[string]bool{parent: true})

	assertUntrusted(t, f.home, worktree)
}

func TestTrustStopsAtAGitSymbolicLinkInsideAListedFolder(t *testing.T) {
	f := newTrustFixture(t)
	parent := f.dir(t, "parent")
	repo := f.dir(t, "parent", "repo")
	if err := os.Symlink(filepath.Join(f.base, "nowhere"), filepath.Join(repo, ".git")); err != nil {
		t.Fatalf("linking .git: %v", err)
	}
	f.trust(t, map[string]bool{parent: true})

	assertUntrusted(t, f.home, repo)
}

func TestTrustAllowsAListedGitRepositoryAndItsFolders(t *testing.T) {
	f := newTrustFixture(t)
	repo := f.dir(t, "repo")
	f.dir(t, "repo", ".git")
	inner := f.dir(t, "repo", "internal", "app")
	f.trust(t, map[string]bool{repo: true})

	assertTrusted(t, f.home, repo)
	assertTrusted(t, f.home, inner)
}

func TestTrustRefusesASymbolicLinkInsideAListedFolderPointingOutside(t *testing.T) {
	f := newTrustFixture(t)
	parent := f.dir(t, "parent")
	outside := f.dir(t, "outside")
	link := filepath.Join(parent, "link")
	if err := os.Symlink(outside, link); err != nil {
		t.Fatalf("linking %s: %v", link, err)
	}
	f.trust(t, map[string]bool{parent: true})

	assertUntrusted(t, f.home, link)
}

func TestTrustMatchesASymlinkedFolderToItsCanonicalEntry(t *testing.T) {
	f := newTrustFixture(t)
	canonical := f.dir(t, "private", "tmp", "project")
	alias := filepath.Join(f.base, "tmp")
	if err := os.Symlink(filepath.Join(f.base, "private", "tmp"), alias); err != nil {
		t.Fatalf("linking %s: %v", alias, err)
	}
	f.trust(t, map[string]bool{canonical: true})

	assertTrusted(t, f.home, filepath.Join(alias, "project"))
}

func TestTrustMatchesACanonicalFolderToASymlinkedEntry(t *testing.T) {
	f := newTrustFixture(t)
	canonical := f.dir(t, "private", "tmp", "project")
	alias := filepath.Join(f.base, "tmp")
	if err := os.Symlink(filepath.Join(f.base, "private", "tmp"), alias); err != nil {
		t.Fatalf("linking %s: %v", alias, err)
	}
	f.trust(t, map[string]bool{filepath.Join(alias, "project"): true})

	assertTrusted(t, f.home, canonical)
}

func TestTrustRefusesEverythingWithoutAClaudeJSON(t *testing.T) {
	f := newTrustFixture(t)
	project := f.dir(t, "project")

	assertUntrusted(t, f.home, project)
}

func TestTrustRefusesAnEntryWhoseDialogWasNotAccepted(t *testing.T) {
	f := newTrustFixture(t)
	project := f.dir(t, "project")
	f.trust(t, map[string]bool{project: false})

	assertUntrusted(t, f.home, project)
}

func TestTrustRefusesAnUnlistedFolder(t *testing.T) {
	f := newTrustFixture(t)
	listed := f.dir(t, "listed")
	other := f.dir(t, "other")
	f.trust(t, map[string]bool{listed: true})

	assertUntrusted(t, f.home, other)
}

func TestTrustAcceptsAFolderGivenWithATrailingSlash(t *testing.T) {
	f := newTrustFixture(t)
	project := f.dir(t, "project")
	f.trust(t, map[string]bool{project: true})

	assertTrusted(t, f.home, project+"/")
}

func TestTrustAcceptsAnEntryWrittenWithATrailingSlash(t *testing.T) {
	f := newTrustFixture(t)
	project := f.dir(t, "project")
	f.trust(t, map[string]bool{project + "/": true})

	assertTrusted(t, f.home, project)
}

func TestTrustIgnoresEntriesForFoldersThatNoLongerExist(t *testing.T) {
	f := newTrustFixture(t)
	project := f.dir(t, "project")
	f.trust(t, map[string]bool{filepath.Join(f.base, "gone"): true, project: true})

	assertTrusted(t, f.home, project)
}

func TestTrustReportsAClaudeJSONItCannotRead(t *testing.T) {
	f := newTrustFixture(t)
	project := f.dir(t, "project")
	if err := os.WriteFile(filepath.Join(f.home, ".claude.json"), []byte("{not json"), 0o600); err != nil {
		t.Fatalf("writing .claude.json: %v", err)
	}

	err := service.CheckTrust(f.home, project)
	if err == nil || !strings.Contains(err.Error(), ".claude.json") {
		t.Errorf("CheckTrust returned %v, want an error naming .claude.json", err)
	}
	var untrusted *service.UntrustedFolderError
	if errors.As(err, &untrusted) {
		t.Errorf("CheckTrust returned an UntrustedFolderError for an unreadable .claude.json, want a read error")
	}
}

func TestTrustNeverWritesClaudeJSON(t *testing.T) {
	f := newTrustFixture(t)
	project := f.dir(t, "project")
	f.trust(t, map[string]bool{project: true})
	path := filepath.Join(f.home, ".claude.json")
	old := time.Now().Add(-time.Hour).Truncate(time.Second)
	if err := os.Chtimes(path, old, old); err != nil {
		t.Fatalf("setting the file's times: %v", err)
	}
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("reading .claude.json: %v", err)
	}

	assertTrusted(t, f.home, project)
	assertUntrusted(t, f.home, f.dir(t, "other"))

	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("reading .claude.json: %v", err)
	}
	if string(after) != string(before) {
		t.Errorf(".claude.json became %q, want it unchanged as %q", after, before)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("reading .claude.json's details: %v", err)
	}
	if !info.ModTime().Equal(old) {
		t.Errorf(".claude.json was modified at %v, want it untouched since %v", info.ModTime(), old)
	}
	if got := info.Mode().Perm(); got != 0o600 {
		t.Errorf(".claude.json's permissions are %v, want them unchanged as 0600", got)
	}
}

func TestClaudeCodesConfigFolderComesFromItsVariable(t *testing.T) {
	for _, tt := range []struct {
		env  []string
		want string
	}{
		{nil, "/Users/test"},
		{[]string{"TERM=xterm", "CLAUDE_CONFIG_DIR=/Users/test/.config/claude"}, "/Users/test/.config/claude"},
		{[]string{"CLAUDE_CONFIG_DIR="}, "/Users/test"},
		{[]string{"CLAUDE_CONFIG_DIR=/a", "CLAUDE_CONFIG_DIR=/b"}, "/b"},
	} {
		if got := service.ClaudeConfigFolder(tt.env, "/Users/test"); got != tt.want {
			t.Errorf("with the environment %q the config folder is %s, want %s", tt.env, got, tt.want)
		}
	}
}

func TestTrustIsReadFromTheFolderGiven(t *testing.T) {
	f := newTrustFixture(t)
	project := f.dir(t, "project")
	config := filepath.Join(f.base, "config")
	if err := os.Mkdir(config, 0o700); err != nil {
		t.Fatalf("creating %s: %v", config, err)
	}
	data := `{"projects": {"` + project + `": {"hasTrustDialogAccepted": true}}}`
	if err := os.WriteFile(filepath.Join(config, ".claude.json"), []byte(data), 0o600); err != nil {
		t.Fatalf("writing the config folder's .claude.json: %v", err)
	}

	assertTrusted(t, config, project)
	assertUntrusted(t, f.home, project)
}

func TestTheTrustedFolderIsTheResolvedOne(t *testing.T) {
	f := newTrustFixture(t)
	project := f.dir(t, "project")
	f.trust(t, map[string]bool{project: true})
	link := filepath.Join(f.base, "link")
	if err := os.Symlink(project, link); err != nil {
		t.Fatalf("linking %s: %v", link, err)
	}

	got, err := service.TrustedFolder(f.home, link)

	if err != nil || got != project {
		t.Errorf("TrustedFolder(%q) returned %q and %v, want %q", link, got, err, project)
	}
}
