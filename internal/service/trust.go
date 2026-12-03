package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
)

// UntrustedFolderError is the error CheckTrust returns for a folder Claude Code hasn't trusted.
type UntrustedFolderError struct {
	Folder string
}

func (e *UntrustedFolderError) Error() string {
	return fmt.Sprintf("Claude Code hasn't trusted %s. Open Claude Code there once and trust it, then start the session again", e.Folder)
}

// CheckTrust fails with an UntrustedFolderError unless the .claude.json in home trusts folder,
// or a folder above it no further up than its git repository. It never writes .claude.json.
func CheckTrust(home, folder string) error {
	trusted, err := trustedFolders(home)
	if err != nil {
		return err
	}
	dir, err := filepath.EvalSymlinks(folder)
	if err != nil {
		return err
	}
	for {
		if trusted[dir] {
			return nil
		}
		_, err := os.Lstat(filepath.Join(dir, ".git"))
		if err == nil {
			break
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return &UntrustedFolderError{Folder: folder}
}

func trustedFolders(home string) (map[string]bool, error) {
	path := filepath.Join(home, ".claude.json")
	data, err := os.ReadFile(path) //nolint:gosec // .claude.json in the service's own HOME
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
