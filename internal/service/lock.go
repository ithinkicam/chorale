package service

import (
	"errors"
	"os"

	"golang.org/x/sys/unix"
)

// ErrLocked is the error AcquireLock returns while another service holds the lock.
var ErrLocked = errors.New("Another Chorale service is already running.") //nolint:revive,staticcheck // the message is shown as it is

// Lock is an exclusive hold on the service's lock file. The system releases it when the process ends.
type Lock struct {
	f *os.File
}

// AcquireLock takes the lock file at path without waiting, creating it if needed.
func AcquireLock(path string) (*Lock, error) {
	f, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE, 0o600) //nolint:gosec // the lock file in the service's own folder
	if err != nil {
		return nil, err
	}
	if err := unix.Flock(int(f.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		_ = f.Close() // the lock's error is the one to report
		if errors.Is(err, unix.EWOULDBLOCK) {
			return nil, ErrLocked
		}
		return nil, err
	}
	return &Lock{f: f}, nil
}

// Release gives up the lock.
func (l *Lock) Release() error {
	if l.f == nil {
		return nil
	}
	err := l.f.Close()
	l.f = nil
	return err
}
