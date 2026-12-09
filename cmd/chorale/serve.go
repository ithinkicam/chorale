package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"

	"github.com/ithinkicam/chorale/internal/api"
	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/version"
)

type adapterArgs []string

func (a *adapterArgs) String() string { return strings.Join(*a, " ") }

func (a *adapterArgs) Set(v string) error {
	*a = append(*a, v)
	return nil
}

type serveConfig struct {
	adapter     string
	adapterArgs []string
	claude      string
}

func runServe(args []string, stderr io.Writer) int {
	flags := flag.NewFlagSet("chorale serve", flag.ContinueOnError)
	flags.SetOutput(stderr)
	var cfg serveConfig
	var extra adapterArgs
	flags.StringVar(&cfg.adapter, "adapter", "", "the absolute path of the adapter executable")
	flags.Var(&extra, "adapter-arg", "an argument for the adapter, repeatable")
	flags.StringVar(&cfg.claude, "claude", "", "the absolute path of the claude command")
	if err := flags.Parse(args); err != nil {
		return 2
	}
	cfg.adapterArgs = extra
	for _, f := range []struct{ name, value string }{{"--adapter", cfg.adapter}, {"--claude", cfg.claude}} {
		if !filepath.IsAbs(f.value) {
			_, _ = fmt.Fprintf(stderr, "chorale serve: %s must be an absolute path\n", f.name)
			return 2
		}
	}
	if err := serve(cfg); err != nil {
		_, _ = fmt.Fprintf(stderr, "chorale serve: %v\n", err)
		return 1
	}
	return 0
}

func serviceDir(home string) string {
	return filepath.Join(home, "Library", "Application Support", "Chorale")
}

func serve(cfg serveConfig) error {
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	dir := serviceDir(home)
	sock := filepath.Join(dir, "serve.sock")
	if err := api.CheckSocketPath(sock); err != nil {
		return err
	}
	if err := privateFolder(dir); err != nil {
		return err
	}
	lock, err := service.AcquireLock(filepath.Join(dir, "serve.lock"))
	if err != nil {
		return err
	}
	defer func() { _ = lock.Release() }() // the system releases it at exit anyway

	logFile, err := openLog(filepath.Join(home, "Library", "Logs", "Chorale"))
	if err != nil {
		return err
	}
	defer func() { _ = logFile.Close() }() // every line was written already
	logger := log.New(logFile, "", log.LstdFlags)

	ln, err := listen(sock)
	if err != nil {
		return err
	}
	manager := service.NewManager(service.Config{
		Dir:         dir,
		Home:        home,
		Adapter:     cfg.adapter,
		AdapterArgs: cfg.adapterArgs,
		Claude:      cfg.claude,
		Env:         os.Environ(),
		Log:         logger,
	})
	manager.Restore()
	server := api.NewServer(manager, api.Options{Version: version.Version, Log: logger, Adapters: manager.AdapterProcesses})

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGTERM, syscall.SIGINT)
	logger.Printf("service %s started on %s with the adapter %s and claude %s", version.Version, sock, cfg.adapter, cfg.claude)
	return serveUntilStopped(server, ln, manager, sock, signals, logger)
}

// serveUntilStopped serves on ln until a signal or a server error, then stops the sessions and
// the server, removes the socket, and returns the server's error.
func serveUntilStopped(server *api.Server, ln *net.UnixListener, manager *service.Manager, sock string, signals <-chan os.Signal, logger *log.Logger) error {
	served := make(chan error, 1)
	go func() { served <- server.Serve(ln) }()
	serveErr := waitToStop(signals, served, logger)
	manager.Shutdown()
	closeErr := server.Close()
	var removeErr error
	if err := os.Remove(sock); err != nil && !errors.Is(err, os.ErrNotExist) {
		removeErr = err
	}
	logger.Printf("service stopped")
	return errors.Join(serveErr, closeErr, removeErr)
}

// waitToStop waits for a signal or for the server to stop serving, and returns the server's error.
func waitToStop(signals <-chan os.Signal, served <-chan error, logger *log.Logger) error {
	select {
	case sig := <-signals:
		logger.Printf("stopping on %v", sig)
		return nil
	case err := <-served:
		if err != nil {
			logger.Printf("stopping because the server failed: %v", err)
		}
		return err
	}
}

func privateFolder(dir string) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	return os.Chmod(dir, 0o700) //nolint:gosec // a folder needs its search bit
}

func openLog(dir string) (*os.File, error) {
	if err := privateFolder(dir); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "serve.log")
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0o600) //nolint:gosec // the log in the service's own folder
	if err != nil {
		return nil, err
	}
	if err := f.Chmod(0o600); err != nil {
		_ = f.Close() // the chmod's error is the one to report
		return nil, err
	}
	return f, nil
}

func listen(sock string) (*net.UnixListener, error) {
	if err := os.Remove(sock); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	old := unix.Umask(0o177)
	ln, err := net.ListenUnix("unix", &net.UnixAddr{Name: sock, Net: "unix"})
	unix.Umask(old)
	if err != nil {
		return nil, err
	}
	ln.SetUnlinkOnClose(false)
	if err := os.Chmod(sock, 0o600); err != nil {
		_ = ln.Close() // the chmod's error is the one to report
		return nil, err
	}
	return ln, nil
}
