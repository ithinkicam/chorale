package service

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestTheLockRefusesASecondHolder(t *testing.T) {
	path := filepath.Join(t.TempDir(), "serve.lock")
	first, err := AcquireLock(path)
	if err != nil {
		t.Fatalf("the first AcquireLock returned %v, want no error", err)
	}
	t.Cleanup(func() { _ = first.Release() }) // a second Release is harmless

	if _, err := AcquireLock(path); !errors.Is(err, ErrLocked) {
		t.Errorf("the second AcquireLock returned %v, want ErrLocked", err)
	}
	if err := first.Release(); err != nil {
		t.Fatalf("Release returned %v, want no error", err)
	}
	again, err := AcquireLock(path)
	if err != nil {
		t.Fatalf("AcquireLock after a release returned %v, want no error", err)
	}
	if err := again.Release(); err != nil {
		t.Errorf("Release returned %v, want no error", err)
	}
}

func TestTheLockFileIsPrivate(t *testing.T) {
	path := filepath.Join(t.TempDir(), "serve.lock")
	l, err := AcquireLock(path)
	if err != nil {
		t.Fatalf("AcquireLock returned %v, want no error", err)
	}
	t.Cleanup(func() { _ = l.Release() }) // releasing a test lock can't fail usefully
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("reading %s: %v", path, err)
	}
	if got := info.Mode().Perm(); got != 0o600 {
		t.Errorf("the lock file's permissions are %v, want 0600", got)
	}
}

func TestTheLockMessageSaysAnotherServiceIsRunning(t *testing.T) {
	if ErrLocked.Error() != "Another Chorale service is already running." {
		t.Errorf("ErrLocked says %q, want %q", ErrLocked, "Another Chorale service is already running.")
	}
}
