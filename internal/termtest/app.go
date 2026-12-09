package termtest

import (
	"testing"

	tea "charm.land/bubbletea/v2"

	"github.com/ithinkicam/chorale/internal/app"
	"github.com/ithinkicam/chorale/internal/theme"
)

// AppOptions say how StartApp runs the app.
type AppOptions struct {
	Options
	// Folder is the folder the app is started in. Empty means the service's project folder.
	Folder string
	// Socket is the socket the app connects to. Empty means the service's own.
	Socket string
	// Starter is how the app starts the service. Nil means it has no way to.
	Starter app.Starter
	// Proxy puts a Proxy between the app and the service.
	Proxy bool
	// Theme is the theme the app draws in. The zero value is the terminal theme.
	Theme theme.Theme
	// Wrap, when set, wraps the app's model before the program runs it.
	Wrap func(tea.Model) tea.Model
}

// App is the app running through termtest against an in-process service.
type App struct {
	*ModelTerm
	// Config is what the app was started with.
	Config app.Config
	// Proxy is the proxy between the app and the service, or nil.
	Proxy *Proxy
}

// StartApp starts the app through app.New with the service's project folder and socket, or the
// proxy's socket, so no test changes the working directory or the environment.
func StartApp(t testing.TB, svc *Service, opts AppOptions) *App {
	t.Helper()
	a := &App{Config: app.Config{Folder: svc.Folder, Socket: svc.Socket}}
	if opts.Folder != "" {
		a.Config.Folder = opts.Folder
	}
	a.Config.Starter = opts.Starter
	a.Config.Theme = opts.Theme
	if opts.Socket != "" {
		a.Config.Socket = opts.Socket
	}
	if opts.Proxy {
		a.Proxy = StartProxy(t, svc.Socket)
		a.Config.Socket = a.Proxy.Socket
	}
	var model tea.Model = app.New(a.Config)
	if opts.Wrap != nil {
		model = opts.Wrap(model)
	}
	a.ModelTerm = StartModel(t, model, opts.Options)
	return a
}
