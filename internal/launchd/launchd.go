// Package launchd builds, installs and removes Chorale's macOS launch agent.
package launchd

import (
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
)

// Label is the launch agent's label.
const Label = "com.github.ithinkicam.chorale"

const (
	adapterFolder = "claude-agent-acp"
	defaultLang   = "en_US.UTF-8"
)

var systemPath = []string{"/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"}

// Agent describes the launch agent for one home folder.
type Agent struct {
	Home    string
	Adapter string
	Claude  string
	Node    string
	Lang    string
}

// NewAgent describes the launch agent for home, finding node on the PATH and reading LANG.
// Node is empty when node isn't on the PATH.
func NewAgent(home, adapter, claude string) Agent {
	a := Agent{Home: home, Adapter: adapter, Claude: claude, Lang: os.Getenv("LANG")}
	if node, err := exec.LookPath("node"); err == nil {
		a.Node = node
	}
	if a.Lang == "" {
		a.Lang = defaultLang
	}
	return a
}

// ServiceFolder returns the service's folder under the home folder.
func (a Agent) ServiceFolder() string {
	return filepath.Join(a.Home, "Library", "Application Support", "Chorale")
}

// Executable returns the path of the copied chorale binary.
func (a Agent) Executable() string {
	return filepath.Join(a.ServiceFolder(), "bin", "chorale")
}

func (a Agent) adapterCopy() string {
	return filepath.Join(a.ServiceFolder(), "adapters", adapterFolder)
}

func (a Agent) adapterRoot() (string, bool) {
	bin := filepath.Dir(a.Adapter)
	modules := filepath.Dir(bin)
	if filepath.Base(bin) != ".bin" || filepath.Base(modules) != "node_modules" {
		return "", false
	}
	return filepath.Dir(modules), true
}

// CopiedAdapter returns the path of the copied adapter that the launch agent runs.
func (a Agent) CopiedAdapter() string {
	if _, ok := a.adapterRoot(); ok {
		return filepath.Join(a.adapterCopy(), "node_modules", ".bin", filepath.Base(a.Adapter))
	}
	return filepath.Join(a.adapterCopy(), filepath.Base(a.Adapter))
}

// LogPath returns the path of the service's log.
func (a Agent) LogPath() string {
	return filepath.Join(a.Home, "Library", "Logs", "Chorale", "serve.log")
}

// Path returns the PATH the launch agent gives the service.
func (a Agent) Path() string {
	var dirs []string
	if a.Node != "" {
		dirs = append(dirs, filepath.Dir(a.Node))
	}
	dirs = append(dirs, filepath.Join(a.Home, ".local", "bin"))
	for _, dir := range systemPath {
		if !slices.Contains(dirs, dir) {
			dirs = append(dirs, dir)
		}
	}
	return strings.Join(dirs, ":")
}

// File returns the path of the launch agent's property list under home.
func File(home string) string {
	return filepath.Join(home, "Library", "LaunchAgents", Label+".plist")
}

type plist struct {
	strings.Builder
	depth int
}

func (p *plist) line(s string) {
	_, _ = p.WriteString(strings.Repeat("\t", p.depth) + s + "\n") // a strings.Builder never fails
}

func (p *plist) text(element, value string) {
	var escaped strings.Builder
	_ = xml.EscapeText(&escaped, []byte(value)) // a strings.Builder never fails
	p.line("<" + element + ">" + escaped.String() + "</" + element + ">")
}

func (p *plist) open(element string) {
	p.line("<" + element + ">")
	p.depth++
}

func (p *plist) close(element string) {
	p.depth--
	p.line("</" + element + ">")
}

// PropertyList returns the launch agent's property list.
func (a Agent) PropertyList() []byte {
	var p plist
	p.line(`<?xml version="1.0" encoding="UTF-8"?>`)
	p.line(`<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`)
	p.line(`<plist version="1.0">`)
	p.open("dict")
	p.text("key", "Label")
	p.text("string", Label)
	p.text("key", "ProgramArguments")
	p.open("array")
	for _, arg := range []string{a.Executable(), "serve", "--adapter", a.CopiedAdapter(), "--claude", a.Claude} {
		p.text("string", arg)
	}
	p.close("array")
	p.text("key", "EnvironmentVariables")
	p.open("dict")
	p.text("key", "LANG")
	p.text("string", a.Lang)
	p.text("key", "PATH")
	p.text("string", a.Path())
	p.close("dict")
	p.text("key", "RunAtLoad")
	p.line("<true/>")
	p.text("key", "KeepAlive")
	p.open("dict")
	p.text("key", "SuccessfulExit")
	p.line("<false/>")
	p.close("dict")
	p.text("key", "StandardOutPath")
	p.text("string", a.LogPath())
	p.text("key", "StandardErrorPath")
	p.text("string", a.LogPath())
	p.text("key", "ProcessType")
	p.text("string", "Standard")
	p.close("dict")
	p.line("</plist>")
	return []byte(p.String())
}

// Runner runs launchctl with the arguments given.
type Runner func(args ...string) error

// Launchctl runs launchctl.
func Launchctl(args ...string) error {
	out, err := exec.Command("launchctl", args...).CombinedOutput() //nolint:gosec // the arguments come from Install and Uninstall
	if err != nil {
		return fmt.Errorf("launchctl %s: %w: %s", strings.Join(args, " "), err, strings.TrimSpace(string(out)))
	}
	return nil
}

func domain() string {
	return fmt.Sprintf("gui/%d", os.Getuid())
}

func target() string {
	return domain() + "/" + Label
}

func unloadIfLoaded(run Runner) error {
	if run("print", target()) != nil {
		return nil
	}
	return run("bootout", target())
}

// Install copies executable and the adapter into the service folder, prepares the log,
// writes the launch agent's file and loads it, unloading any loaded copy first.
func Install(a Agent, executable string, run Runner) error {
	if a.Node == "" {
		return errors.New("node isn't on the PATH, and the adapter needs it")
	}
	if err := privateFolder(filepath.Dir(a.Executable())); err != nil {
		return err
	}
	if err := CopyFile(executable, a.Executable()); err != nil {
		return err
	}
	if root, ok := a.adapterRoot(); ok {
		if err := CopyTree(root, a.adapterCopy()); err != nil {
			return err
		}
	} else {
		if err := privateFolder(a.adapterCopy()); err != nil {
			return err
		}
		if err := CopyFile(a.Adapter, a.CopiedAdapter()); err != nil {
			return err
		}
	}
	if err := prepareLog(a.LogPath()); err != nil {
		return err
	}
	if err := writeAgentFile(File(a.Home), a.PropertyList()); err != nil {
		return err
	}
	if err := unloadIfLoaded(run); err != nil {
		return err
	}
	return run("bootstrap", domain(), File(a.Home))
}

// Uninstall unloads the launch agent if it is loaded and removes its file.
func Uninstall(home string, run Runner) error {
	if err := unloadIfLoaded(run); err != nil {
		return err
	}
	if err := os.Remove(File(home)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

func privateFolder(dir string) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	return os.Chmod(dir, 0o700) //nolint:gosec // a folder needs its search bit
}

func prepareLog(path string) error {
	if err := privateFolder(filepath.Dir(path)); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0o600) //nolint:gosec // the log in the service's own folder
	if err != nil {
		return err
	}
	if err := f.Chmod(0o600); err != nil {
		_ = f.Close() // the chmod's error is the one to report
		return err
	}
	return f.Close()
}

func writeAgentFile(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil { //nolint:gosec // launchd reads LaunchAgents
		return err
	}
	return writeAtomically(path, func(f *os.File) error {
		_, err := f.Write(data)
		return err
	}, 0o644)
}

func writeAtomically(path string, write func(*os.File) error, mode fs.FileMode) error {
	f, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+"-")
	if err != nil {
		return err
	}
	if err := write(f); err != nil {
		_ = f.Close()           // the write's error is the one to report
		_ = os.Remove(f.Name()) // a leftover temporary file is harmless
		return err
	}
	if err := f.Chmod(mode); err != nil {
		_ = f.Close()           // the chmod's error is the one to report
		_ = os.Remove(f.Name()) // a leftover temporary file is harmless
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(f.Name()) // a leftover temporary file is harmless
		return err
	}
	return os.Rename(f.Name(), path)
}

// CopyFile copies the file at src, following a symbolic link, to dest with its mode bits.
func CopyFile(src, dest string) error {
	in, err := os.Open(src) //nolint:gosec // a path the user gave
	if err != nil {
		return err
	}
	defer func() { _ = in.Close() }() // only read from
	info, err := in.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("%s is not a regular file", src)
	}
	return writeAtomically(dest, func(f *os.File) error {
		_, err := io.Copy(f, in)
		return err
	}, info.Mode().Perm())
}

// CopyTree replaces dest with a copy of the folder root, keeping relative symbolic links
// that stay inside root. It refuses absolute links and links out of root, and leaves an
// earlier copy at dest in place when it fails.
func CopyTree(root, dest string) error {
	parent := filepath.Dir(dest)
	if err := privateFolder(parent); err != nil {
		return err
	}
	staging, err := os.MkdirTemp(parent, "."+filepath.Base(dest)+"-")
	if err != nil {
		return err
	}
	if err := copyInto(root, staging); err != nil {
		_ = os.RemoveAll(staging) // a failed staging copy is never used
		return err
	}
	old := staging + ".old"
	if err := os.Rename(dest, old); err != nil && !errors.Is(err, fs.ErrNotExist) {
		_ = os.RemoveAll(staging) // a failed staging copy is never used
		return err
	}
	if err := os.Rename(staging, dest); err != nil {
		_ = os.Rename(old, dest) // putting the earlier copy back is all that's left to try
		_ = os.RemoveAll(staging)
		return err
	}
	return os.RemoveAll(old)
}

func copyInto(root, dest string) error {
	return filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		to := filepath.Join(dest, rel)
		switch {
		case rel == ".":
			return nil
		case d.IsDir():
			return os.Mkdir(to, 0o700)
		case d.Type()&fs.ModeSymlink != 0:
			return copyLink(root, path, to)
		case d.Type().IsRegular():
			return CopyFile(path, to)
		}
		return fmt.Errorf("%s is neither a file, a folder nor a symbolic link", path)
	})
}

func copyLink(root, path, to string) error {
	link, err := os.Readlink(path)
	if err != nil {
		return err
	}
	if filepath.IsAbs(link) {
		return fmt.Errorf("%s is an absolute symbolic link to %s", path, link)
	}
	rel, err := filepath.Rel(root, filepath.Join(filepath.Dir(path), link))
	if err != nil {
		return err
	}
	if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return fmt.Errorf("%s links to %s, outside %s", path, link, root)
	}
	return os.Symlink(link, to)
}
