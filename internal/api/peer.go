package api

import (
	"errors"
	"fmt"
	"net"
	"os"
	"slices"
)

// ErrOtherUser is the error CheckPeer returns for a connection from another user.
var ErrOtherUser = errors.New("the connection comes from another user")

// ErrFromAdapter is the error CheckPeer returns for a connection from an adapter or a process it started.
var ErrFromAdapter = errors.New("the connection comes from Claude Code's adapter or a process it started")

// CheckPeer fails unless the process at the other end of conn belongs to this user and doesn't
// descend from any of the adapters' processes.
func CheckPeer(conn *net.UnixConn, adapters []int) error {
	_, err := peerProcess(conn, adapters)
	return err
}

// peerProcess checks the peer as CheckPeer does, and returns its process identifier.
func peerProcess(conn *net.UnixConn, adapters []int) (int, error) {
	uid, pid, err := peerCredentials(conn)
	if err != nil {
		return 0, fmt.Errorf("could not read the connecting process: %w", err)
	}
	if err := checkUser(uid, os.Getuid()); err != nil {
		return pid, fmt.Errorf("process %d: %w", pid, err)
	}
	descends, err := descendsFrom(pid, adapters, parentProcess)
	if err != nil {
		return pid, fmt.Errorf("could not trace the connecting process %d: %w", pid, err)
	}
	if descends {
		return pid, fmt.Errorf("process %d: %w", pid, ErrFromAdapter)
	}
	return pid, nil
}

func checkUser(peer, own int) error {
	if peer != own {
		return ErrOtherUser
	}
	return nil
}

// descendsFrom reports whether pid is one of adapters or descends from one, following parent.
func descendsFrom(pid int, adapters []int, parent func(int) (int, error)) (bool, error) {
	if len(adapters) == 0 {
		return false, nil
	}
	seen := make(map[int]bool)
	for pid > 1 {
		if slices.Contains(adapters, pid) {
			return true, nil
		}
		if seen[pid] {
			return false, fmt.Errorf("the process table loops at %d", pid)
		}
		seen[pid] = true
		ppid, err := parent(pid)
		if err != nil {
			return false, err
		}
		pid = ppid
	}
	return false, nil
}
