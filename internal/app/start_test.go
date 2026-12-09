package app_test

import (
	"testing"

	"github.com/ithinkicam/chorale/internal/termtest"
)

// startApp runs the app against an in-process service that holds no session.
func startApp(t *testing.T, opts termtest.Options) *termtest.ModelTerm {
	t.Helper()
	svc := termtest.StartService(t, termtest.ServiceOptions{})
	return termtest.StartApp(t, svc, termtest.AppOptions{Options: opts}).ModelTerm
}
