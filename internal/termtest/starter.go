package termtest

import (
	"errors"
	"net"
	"sync"
	"testing"
)

// ServiceStarter starts a Service that was left not listening, as Chorale starts chorale serve.
// It can be told to fail, or to wait until the test lets it go on.
type ServiceStarter struct {
	svc *Service

	mu    sync.Mutex
	calls int
	err   error
	gate  chan struct{}
}

// Starter returns a starter for a service that StartService left not listening.
func (s *Service) Starter(t testing.TB) *ServiceStarter {
	t.Helper()
	return &ServiceStarter{svc: s}
}

// Start makes the service listen, unless the starter was told to fail, once any hold is released.
func (st *ServiceStarter) Start() error {
	st.mu.Lock()
	st.calls++
	err, gate := st.err, st.gate
	st.mu.Unlock()
	if gate != nil {
		<-gate
	}
	if err != nil {
		return err
	}
	ln, err := net.ListenUnix("unix", &net.UnixAddr{Name: st.svc.Socket, Net: "unix"})
	if err != nil {
		return err
	}
	go func() { _ = st.svc.server.Serve(ln) }() // Serve's error after Close is nil, and Close is how the test ends it
	return nil
}

// Calls returns how many times the starter has been asked to start the service.
func (st *ServiceStarter) Calls() int {
	st.mu.Lock()
	defer st.mu.Unlock()
	return st.calls
}

// FailWith makes every start fail with a new error that says reason.
func (st *ServiceStarter) FailWith(reason string) {
	st.mu.Lock()
	defer st.mu.Unlock()
	st.err = errors.New(reason)
}

// Hold makes each start wait until Release.
func (st *ServiceStarter) Hold() {
	st.mu.Lock()
	defer st.mu.Unlock()
	st.gate = make(chan struct{})
}

// Release lets the starts that are waiting go on, and stops holding.
func (st *ServiceStarter) Release() {
	st.mu.Lock()
	defer st.mu.Unlock()
	if st.gate != nil {
		close(st.gate)
		st.gate = nil
	}
}
