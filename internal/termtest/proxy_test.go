package termtest

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/service"
)

func throughProxy(t *testing.T, p *Proxy) *api.Client {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	c, err := api.Dial(ctx, p.Socket)
	if err != nil {
		t.Fatalf("connecting through the proxy: %v", err)
	}
	t.Cleanup(func() { _ = c.Close() }) // the connection may be dropped already
	return c
}

func readySessionOf(t *testing.T, s *Service) string {
	t.Helper()
	id, err := start(t, s)
	if err != nil {
		t.Fatalf("starting a session: %v", err)
	}
	waitForState(t, s, service.StateReady)
	return id
}

// promptEvents reads the session's events straight from the service and returns the prompts.
func promptsOf(t *testing.T, s *Service, id string) []string {
	t.Helper()
	c := s.Dial(t)
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	var result struct {
		LastSeq int64 `json:"lastSeq"`
	}
	if err := c.Call(ctx, "session.subscribe", map[string]any{"session": id, "after": 0}, &result); err != nil {
		t.Fatalf("session.subscribe: %v", err)
	}
	var prompts []string
	for range result.LastSeq {
		e, err := c.Next(ctx)
		if err != nil {
			t.Fatalf("reading the replay: %v", err)
		}
		if e.Kind == service.KindPrompt {
			prompts = append(prompts, e.Text)
		}
	}
	return prompts
}

func prompt(c *api.Client, id string) error {
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	return c.Call(ctx, "session.prompt", map[string]string{"session": id, "text": "hello"}, nil)
}

func TestAProxyForwardsWhatItIsNotToldToDrop(t *testing.T) {
	s := StartService(t, ServiceOptions{})
	p := StartProxy(t, s.Socket)
	id := readySessionOf(t, s)
	if err := prompt(throughProxy(t, p), id); err != nil {
		t.Fatalf("a prompt through the proxy failed: %v", err)
	}
	if got := promptsOf(t, s, id); len(got) != 1 {
		t.Errorf("the service holds the prompts %q, want one", got)
	}
}

func TestAProxyDropsBeforeForwardingANamedMethod(t *testing.T) {
	s := StartService(t, ServiceOptions{})
	p := StartProxy(t, s.Socket)
	id := readySessionOf(t, s)
	p.DropBefore("session.prompt")
	c := throughProxy(t, p)

	err := prompt(c, id)

	if err == nil {
		t.Error("the prompt was answered, want the connection dropped")
	}
	if got := promptsOf(t, s, id); len(got) != 0 {
		t.Errorf("the service holds the prompts %q, want none, because the proxy dropped before forwarding", got)
	}
}

func TestAProxyDropsAfterForwardingANamedMethod(t *testing.T) {
	s := StartService(t, ServiceOptions{})
	p := StartProxy(t, s.Socket)
	id := readySessionOf(t, s)
	p.DropAfter("session.prompt")
	c := throughProxy(t, p)

	err := prompt(c, id)

	if err == nil || errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("the prompt gave %v, want the connection dropped before the answer", err)
	}
	if got := promptsOf(t, s, id); len(got) != 1 || got[0] != "hello" {
		t.Errorf("the service holds the prompts %q, want hello, because the proxy forwarded it", got)
	}
}

func TestAProxyDropsOnlyOnce(t *testing.T) {
	s := StartService(t, ServiceOptions{})
	p := StartProxy(t, s.Socket)
	id := readySessionOf(t, s)
	p.DropBefore("session.prompt")
	_ = prompt(throughProxy(t, p), id) // the dropped one
	if err := prompt(throughProxy(t, p), id); err != nil {
		t.Errorf("the second prompt failed with %v, want it forwarded", err)
	}
}

func TestAProxyDropsOnDemand(t *testing.T) {
	s := StartService(t, ServiceOptions{})
	p := StartProxy(t, s.Socket)
	c := throughProxy(t, p)
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	if err := c.Call(ctx, "service.status", nil, nil); err != nil {
		t.Fatalf("service.status through the proxy: %v", err)
	}

	p.Drop()

	select {
	case <-c.Done():
	case <-time.After(DefaultTimeout):
		t.Error("the connection was still open after Drop")
	}
}

func TestAProxyHoldsEventsUntilTheyAreReleased(t *testing.T) {
	s := StartService(t, ServiceOptions{})
	p := StartProxy(t, s.Socket)
	id := readySessionOf(t, s)
	c := throughProxy(t, p)
	p.Hold()
	ctx, cancel := context.WithTimeout(context.Background(), DefaultTimeout)
	defer cancel()
	if err := c.Call(ctx, "session.subscribe", map[string]any{"session": id, "after": 0}, nil); err != nil {
		t.Fatalf("session.subscribe: %v", err)
	}

	short, stop := context.WithTimeout(ctx, 300*time.Millisecond)
	defer stop()
	if e, err := c.Next(short); err == nil {
		t.Fatalf("an event arrived while they were held: %+v", e)
	}
	p.Release()

	first, err := c.Next(ctx)
	if err != nil || first.Seq != 1 {
		t.Errorf("after the release the first event is %+v (%v), want event 1", first, err)
	}
}
