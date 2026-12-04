package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestAClientArrivingAfterCloseIsRefused(t *testing.T) {
	s := NewServer(&fakeBackend{}, Options{})
	if err := s.Close(); err != nil {
		t.Fatalf("Close returned %v, want no error", err)
	}
	r := httptest.NewRequest(http.MethodGet, "/v1", nil)
	r.Header.Set("Connection", "Upgrade")
	r.Header.Set("Upgrade", "websocket")
	r.Header.Set("Sec-WebSocket-Version", "13")
	r.Header.Set("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
	w := httptest.NewRecorder()

	s.serveWebSocket(w, r)

	if w.Code != http.StatusServiceUnavailable {
		t.Errorf("the upgrade after Close got status %d, want %d", w.Code, http.StatusServiceUnavailable)
	}
}
