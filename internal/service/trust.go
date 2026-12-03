package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// UntrustedFolderError is the error CheckTrust returns for a folder Claude Code hasn't trusted.
type UntrustedFolderError struct {
	Folder string
}

func (e *UntrustedFolderError) Error() string {
	return fmt.Sprintf("Claude Code hasn't trusted %s. Open Claude Code there once and trust it, then start the session again", e.Folder)
}

// ClaudeConfigFolder returns the folder holding Claude Code's .claude.json: CLAUDE_CONFIG_DIR
// when env sets it, and home otherwise.
func ClaudeConfigFolder(env []string, home string) string {
	config := ""
	for _, entry := range env {
		if value, ok := strings.CutPrefix(entry, "CLAUDE_CONFIG_DIR="); ok {
			config = value
		}
	}
	if config == "" {
		return home
	}
	return config
}

// CheckTrust fails with an UntrustedFolderError unless the .claude.json in config trusts folder,
// or a folder above it no further up than its git repository. It never writes .claude.json.
func CheckTrust(config, folder string) error {
	_, err := TrustedFolder(config, folder)
	return err
}

// TrustedFolder checks folder as CheckTrust does, and returns it with its symbolic links resolved.
func TrustedFolder(config, folder string) (string, error) {
	trusted, err := trustedFolders(config)
	if err != nil {
		return "", err
	}
	resolved, err := filepath.EvalSymlinks(folder)
	if err != nil {
		return "", err
	}
	dir := resolved
	for {
		if trusted[dir] {
			return resolved, nil
		}
		_, err := os.Lstat(filepath.Join(dir, ".git"))
		if err == nil {
			break
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return "", err
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return "", &UntrustedFolderError{Folder: folder}
}

func trustedFolders(configDir string) (map[string]bool, error) {
	path := filepath.Join(configDir, ".claude.json")
	data, err := os.ReadFile(path) //nolint:gosec // Claude Code's own .claude.json
	if errors.Is(err, fs.ErrNotExist) {
		return map[string]bool{}, nil
	}
	if err != nil {
		return nil, err
	}
	var config struct {
		Projects map[string]struct {
			HasTrustDialogAccepted bool `json:"hasTrustDialogAccepted"`
		} `json:"projects"`
	}
	if err := json.Unmarshal(data, &config); err != nil {
		return nil, fmt.Errorf("could not read %s: %w", path, err)
	}
	trusted := make(map[string]bool)
	for project, entry := range config.Projects {
		if !entry.HasTrustDialogAccepted || !filepath.IsAbs(project) {
			continue
		}
		resolved, err := filepath.EvalSymlinks(project)
		if err != nil {
			resolved = filepath.Clean(project)
		}
		trusted[resolved] = true
	}
	return trusted, nil
}
