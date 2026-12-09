package client_test

import (
	"errors"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"

	tea "charm.land/bubbletea/v2"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/client"
	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/termtest"
)

func connect(t *testing.T, s *termtest.Service, number int) client.ConnectedMsg {
	t.Helper()
	msg, ok := client.Connect(number, s.Socket, client.ConnectLimit)().(client.ConnectedMsg)
	if !ok || msg.Err != nil {
		t.Fatalf("connecting gave %#v, want a connection", msg)
	}
	t.Cleanup(func() { _ = msg.Client.Close() }) // the connection may be closed already
	return msg
}

func reply(t *testing.T, cmd tea.Cmd) client.ReplyMsg {
	t.Helper()
	msg, ok := cmd().(client.ReplyMsg)
	if !ok {
		t.Fatalf("the command gave %T, want a ReplyMsg", cmd())
	}
	return msg
}

func TestConnectingGivesTheSessionsAndItsNumber(t *testing.T) {
	s := termtest.StartService(t, termtest.ServiceOptions{})
	msg := connect(t, s, 7)
	if msg.Number != 7 || len(msg.Sessions) != 0 {
		t.Errorf("connecting gave connection %d with %d sessions, want connection 7 with none", msg.Number, len(msg.Sessions))
	}
}

func TestConnectingWhereNothingListensIsNotListening(t *testing.T) {
	dir := shortFolder(t)
	missing := filepath.Join(dir, "none.sock")
	refused := filepath.Join(dir, "refused.sock")
	ln, err := net.ListenUnix("unix", &net.UnixAddr{Name: refused, Net: "unix"})
	if err != nil {
		t.Fatal(err)
	}
	ln.SetUnlinkOnClose(false)
	if err := ln.Close(); err != nil {
		t.Fatal(err)
	}
	for name, socket := range map[string]string{"a missing socket": missing, "a socket that refuses": refused} {
		msg := client.Connect(3, socket, client.ConnectLimit)().(client.ConnectedMsg)
		if msg.Number != 3 || msg.Failure != client.NotListening || msg.Err == nil || msg.Client != nil {
			t.Errorf("connecting to %s gave number %d, failure %v, error %v; want number 3, NotListening and an error", name, msg.Number, msg.Failure, msg.Err)
		}
	}
}

func shortFolder(t *testing.T) string {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "ch-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) }) // a leftover temporary folder is harmless
	return dir
}

func TestConnectingToASocketThatNeverAnswersIsNotAnswering(t *testing.T) {
	socket := filepath.Join(shortFolder(t), "mute.sock")
	ln, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() }) // the test is over with it
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			t.Cleanup(func() { _ = conn.Close() }) // the test is over with it
		}
	}()
	started := time.Now()
	msg := client.Connect(1, socket, 300*time.Millisecond)().(client.ConnectedMsg)
	if msg.Failure != client.NotAnswering {
		t.Errorf("connecting gave failure %v (%v), want NotAnswering", msg.Failure, msg.Err)
	}
	if took := time.Since(started); took > 3*time.Second {
		t.Errorf("connecting took %v, want it to stop at its 300ms limit", took)
	}
}

func TestACallCarriesItsConnectionNumberAndKey(t *testing.T) {
	s := termtest.StartService(t, termtest.ServiceOptions{})
	c := connect(t, s, 4).Client
	started := reply(t, client.Start(4, c, s.Folder))
	if started.Err != nil || started.Number != 4 || started.Method != "session.start" || started.Session == "" || started.Key != s.Folder {
		t.Errorf("starting gave %+v, want connection 4, session.start, a session and the folder as key", started)
	}
	listed := reply(t, client.List(4, c))
	if listed.Err != nil || len(listed.Sessions) != 1 || listed.Sessions[0].Session != started.Session {
		t.Errorf("listing gave %+v, want the started session", listed)
	}
}

func TestAnErrorTheServiceAnswersWithKeepsItsCode(t *testing.T) {
	s := termtest.StartService(t, termtest.ServiceOptions{Untrusted: true})
	c := connect(t, s, 1).Client
	got := reply(t, client.Start(1, c, s.Folder))
	var refused *api.Error
	if !errors.As(got.Err, &refused) || refused.Code != service.CodeUntrusted {
		t.Errorf("starting in an untrusted folder gave %v, want an error with code %d", got.Err, service.CodeUntrusted)
	}
	answered := reply(t, client.Answer(1, c, "nobody", "yes"))
	if !errors.As(answered.Err, &refused) || refused.Code != service.CodeNoRequest || answered.Key != "nobody" {
		t.Errorf("answering an unknown request gave %v with key %q, want code %d and key nobody", answered.Err, answered.Key, service.CodeNoRequest)
	}
}

func TestSubscribingGivesWhereTheReplayEnds(t *testing.T) {
	s := termtest.StartService(t, termtest.ServiceOptions{})
	c := connect(t, s, 1).Client
	id := reply(t, client.Start(1, c, s.Folder)).Session
	waitReady(t, c, id)
	got := reply(t, client.Subscribe(1, c, id, 0))
	if got.Err != nil || got.LastSeq < 2 || got.Key != id {
		t.Errorf("subscribing gave %+v, want no error, a last event of 2 or more and the session as key", got)
	}
}

func waitReady(t *testing.T, c *api.Client, id string) {
	t.Helper()
	deadline := time.Now().Add(termtest.DefaultTimeout)
	for {
		for _, info := range reply(t, client.List(1, c)).Sessions {
			if info.Session == id && info.State == service.StateReady {
				return
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("session %s never became ready", id)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestEventsThatHaveArrivedComeAsOneMessage(t *testing.T) {
	s := termtest.StartService(t, termtest.ServiceOptions{})
	c := connect(t, s, 5).Client
	id := reply(t, client.Start(5, c, s.Folder)).Session
	waitReady(t, c, id)
	got := reply(t, client.Subscribe(5, c, id, 0))
	time.Sleep(300 * time.Millisecond)

	msg, ok := client.Events(5, c)().(client.EventsMsg)

	if !ok || msg.Number != 5 {
		t.Fatalf("the reader gave %#v, want events of connection 5", msg)
	}
	if want := int(got.LastSeq); len(msg.Events) != want {
		t.Errorf("the reader gave %d events in one message, want all %d of the replay", len(msg.Events), want)
	}
	for i, e := range msg.Events {
		if e.Seq != int64(i+1) {
			t.Errorf("event %d has number %d, want them in order", i, e.Seq)
		}
	}
}

func TestTheReaderEndsWithALostMessageThatCarriesItsNumber(t *testing.T) {
	s := termtest.StartService(t, termtest.ServiceOptions{})
	c := connect(t, s, 9).Client
	s.Close()

	msg, ok := client.Events(9, c)().(client.LostMsg)

	if !ok || msg.Number != 9 || msg.Err == nil {
		t.Errorf("after the service stopped the reader gave %#v, want a LostMsg for connection 9 with an error", msg)
	}
}

func TestEventsOfAnEndedConnectionAreStillDeliveredBeforeItsLostMessage(t *testing.T) {
	s := termtest.StartService(t, termtest.ServiceOptions{})
	c := connect(t, s, 2).Client
	id := reply(t, client.Start(2, c, s.Folder)).Session
	waitReady(t, c, id)
	reply(t, client.Subscribe(2, c, id, 0))
	time.Sleep(300 * time.Millisecond)
	s.Close()
	time.Sleep(300 * time.Millisecond)

	if _, ok := client.Events(2, c)().(client.EventsMsg); !ok {
		t.Error("the events that had arrived before the connection ended were not delivered")
	}
	if _, ok := client.Events(2, c)().(client.LostMsg); !ok {
		t.Error("the reader after them did not end with a LostMsg")
	}
}

func TestRetryAfterSendsItsNumberOnceTheTimeHasPassed(t *testing.T) {
	started := time.Now()
	msg, ok := client.RetryAfter(6, 50*time.Millisecond)().(client.RetryMsg)
	if !ok || msg.Number != 6 {
		t.Errorf("the retry gave %#v, want a RetryMsg for attempt 6", msg)
	}
	if took := time.Since(started); took < 50*time.Millisecond {
		t.Errorf("the retry came after %v, want at least 50ms", took)
	}
}

func TestTheTimesAreTheOnesTheDesignGives(t *testing.T) {
	if client.ConnectLimit != 5*time.Second || client.RetryInterval != 2*time.Second {
		t.Errorf("the connect limit is %v and the retry interval %v, want 5s and 2s", client.ConnectLimit, client.RetryInterval)
	}
}
