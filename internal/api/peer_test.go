package api

import (
	"errors"
	"net"
	"os"
	"path/filepath"
	"testing"
)

func TestThePeerUserCheck(t *testing.T) {
	if err := checkUser(501, 501); err != nil {
		t.Errorf("checkUser for the same user returned %v, want no error", err)
	}
	if err := checkUser(502, 501); !errors.Is(err, ErrOtherUser) {
		t.Errorf("checkUser for another user returned %v, want ErrOtherUser", err)
	}
	if err := checkUser(0, 501); !errors.Is(err, ErrOtherUser) {
		t.Errorf("checkUser for root returned %v, want ErrOtherUser", err)
	}
}

type processTable map[int]int

func (p processTable) parent(pid int) (int, error) {
	ppid, ok := p[pid]
	if !ok {
		return 0, errors.New("no such process")
	}
	return ppid, nil
}

func TestTheDescentCheck(t *testing.T) {
	table := processTable{
		1:   0,
		50:  1,
		100: 50,
		101: 100,
		102: 101,
		103: 102,
		200: 50,
		300: 1,
	}
	tests := []struct {
		name     string
		peer     int
		adapters []int
		want     bool
	}{
		{"the adapter itself", 100, []int{100}, true},
		{"a child of the adapter", 101, []int{100}, true},
		{"a great-grandchild of the adapter", 103, []int{100}, true},
		{"a sibling of the adapter", 200, []int{100}, false},
		{"the adapter's parent", 50, []int{100}, false},
		{"an unrelated process", 300, []int{100}, false},
		{"a process when no adapter runs", 103, nil, false},
		{"a descendant of a second adapter", 103, []int{300, 101}, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := descendsFrom(tt.peer, tt.adapters, table.parent)
			if err != nil {
				t.Fatalf("descendsFrom returned %v, want no error", err)
			}
			if got != tt.want {
				t.Errorf("descendsFrom(%d, %v) is %v, want %v", tt.peer, tt.adapters, got, tt.want)
			}
		})
	}
}

func TestTheDescentCheckFailsWhenAParentCantBeRead(t *testing.T) {
	table := processTable{103: 102}
	if _, err := descendsFrom(103, []int{100}, table.parent); err == nil {
		t.Error("descendsFrom returned no error for a missing parent, want one")
	}
}

func TestTheDescentCheckEndsOnALoop(t *testing.T) {
	table := processTable{7: 8, 8: 7}
	if _, err := descendsFrom(7, []int{100}, table.parent); err == nil {
		t.Error("descendsFrom returned no error for a loop in the process table, want one")
	}
}

func unixPair(t *testing.T) *net.UnixConn {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "peer-")
	if err != nil {
		t.Fatalf("creating a folder under /tmp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) }) // a leftover folder is harmless
	ln, err := net.ListenUnix("unix", &net.UnixAddr{Name: filepath.Join(dir, "s.sock"), Net: "unix"})
	if err != nil {
		t.Fatalf("listening: %v", err)
	}
	t.Cleanup(func() { _ = ln.Close() }) // closing a test listener can't fail usefully
	accepted := make(chan *net.UnixConn, 1)
	go func() {
		conn, err := ln.AcceptUnix()
		if err != nil {
			accepted <- nil
			return
		}
		accepted <- conn
	}()
	client, err := net.DialUnix("unix", nil, ln.Addr().(*net.UnixAddr))
	if err != nil {
		t.Fatalf("dialling: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() }) // closing a test connection can't fail usefully
	server := <-accepted
	if server == nil {
		t.Fatal("accepting failed")
	}
	t.Cleanup(func() { _ = server.Close() }) // closing a test connection can't fail usefully
	return server
}

func TestCheckPeerAllowsThisUser(t *testing.T) {
	server := unixPair(t)
	if err := CheckPeer(server, nil); err != nil {
		t.Errorf("CheckPeer returned %v, want no error", err)
	}
}

func TestCheckPeerRefusesADescendantOfTheAdapter(t *testing.T) {
	server := unixPair(t)
	err := CheckPeer(server, []int{os.Getppid()})
	if !errors.Is(err, ErrFromAdapter) {
		t.Errorf("CheckPeer for a child of the adapter returned %v, want ErrFromAdapter", err)
	}
}

func TestAPeerInAnAdaptersProcessGroupIsRefused(t *testing.T) {
	table := processTable{1: 0, 50: 1, 100: 50, 101: 100, 400: 1, 500: 1}
	groups := processTable{100: 100, 101: 100, 400: 100, 500: 500, 50: 50}
	tests := []struct {
		name string
		peer int
		want bool
	}{
		{"a child of the adapter", 101, true},
		{"a job left behind in the adapter's group", 400, true},
		{"a process in a group of its own", 500, false},
		{"the adapter's parent", 50, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := fromAdapter(tt.peer, []int{100}, table.parent, groups.parent)
			if err != nil {
				t.Fatalf("fromAdapter returned %v, want no error", err)
			}
			if got != tt.want {
				t.Errorf("fromAdapter(%d) is %v, want %v", tt.peer, got, tt.want)
			}
		})
	}
}

func TestTheGroupCheckFailsWhenTheGroupCantBeRead(t *testing.T) {
	table := processTable{1: 0, 400: 1}
	if _, err := fromAdapter(400, []int{100}, table.parent, processTable{}.parent); err == nil {
		t.Error("fromAdapter returned no error for an unreadable process group, want one")
	}
}

func TestAPeerWithNoProcessIdentifierIsNotAskedForItsGroup(t *testing.T) {
	asked := false
	group := func(int) (int, error) {
		asked = true
		return 100, nil
	}
	parent := func(int) (int, error) { return 1, nil }

	if _, err := fromAdapter(0, []int{100}, parent, group); err == nil {
		t.Error("fromAdapter(0) returned no error, want one saying the process can't be traced")
	}
	if asked {
		t.Error("fromAdapter(0) read a process group, want none read for process 0")
	}
}
