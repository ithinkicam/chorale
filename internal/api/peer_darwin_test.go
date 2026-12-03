//go:build darwin

package api

import (
	"os"
	"testing"
)

func TestTheMacOSPeerCallReadsThisProcess(t *testing.T) {
	server := unixPair(t)

	uid, pid, err := peerCredentials(server)
	if err != nil {
		t.Fatalf("peerCredentials returned %v, want no error", err)
	}
	if uid != os.Getuid() || pid != os.Getpid() {
		t.Errorf("the peer is user %d, process %d, want user %d, process %d", uid, pid, os.Getuid(), os.Getpid())
	}
}

func TestTheMacOSParentCallReadsThisProcessesParent(t *testing.T) {
	ppid, err := parentProcess(os.Getpid())
	if err != nil {
		t.Fatalf("parentProcess returned %v, want no error", err)
	}
	if ppid != os.Getppid() {
		t.Errorf("the parent is %d, want %d", ppid, os.Getppid())
	}
}
