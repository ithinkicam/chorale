package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"os/user"
	"path/filepath"

	"github.com/ithinkicam/chorale/internal/launchd"
)

func runService(args []string, stdout, stderr io.Writer) int {
	if len(args) > 0 {
		switch args[0] {
		case "install":
			return runInstall(args[1:], stdout, stderr)
		case "uninstall":
			return runUninstall(args[1:], stderr)
		}
	}
	_, _ = fmt.Fprintln(stderr, "chorale service: give install or uninstall")
	return 2
}

func runInstall(args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("chorale service install", flag.ContinueOnError)
	flags.SetOutput(stderr)
	printOnly := flags.Bool("print", false, "print the launch agent, and write, copy and load nothing")
	adapter := flags.String("adapter", "", "the absolute path of the adapter executable")
	claude := flags.String("claude", "", "the absolute path of the claude command")
	if err := flags.Parse(args); err != nil {
		return 2
	}
	for _, f := range []struct{ name, value string }{{"--adapter", *adapter}, {"--claude", *claude}} {
		if !filepath.IsAbs(f.value) {
			_, _ = fmt.Fprintf(stderr, "chorale service install: %s must be an absolute path\n", f.name)
			return 2
		}
	}
	home, err := os.UserHomeDir()
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "chorale service install: %v\n", err)
		return 1
	}
	agent := launchd.NewAgent(home, *adapter, *claude)
	if *printOnly {
		if _, err := stdout.Write(agent.PropertyList()); err != nil {
			return 1
		}
		return 0
	}
	if err := install(agent); err != nil {
		_, _ = fmt.Fprintf(stderr, "chorale service install: %v\n", err)
		return 1
	}
	return 0
}

func install(agent launchd.Agent) error {
	if err := ownHome(agent.Home, "installs"); err != nil {
		return err
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	exe, err = filepath.EvalSymlinks(exe)
	if err != nil {
		return err
	}
	return launchd.Install(agent, exe, launchd.Launchctl)
}

func runUninstall(args []string, stderr io.Writer) int {
	flags := flag.NewFlagSet("chorale service uninstall", flag.ContinueOnError)
	flags.SetOutput(stderr)
	if err := flags.Parse(args); err != nil {
		return 2
	}
	if err := uninstall(); err != nil {
		_, _ = fmt.Fprintf(stderr, "chorale service uninstall: %v\n", err)
		return 1
	}
	return 0
}

func uninstall() error {
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	if err := ownHome(home, "uninstalls"); err != nil {
		return err
	}
	return launchd.Uninstall(home, launchd.Launchctl)
}

func ownHome(home, verb string) error {
	account, err := user.Current()
	if err != nil {
		return err
	}
	if filepath.Clean(home) != filepath.Clean(account.HomeDir) {
		return fmt.Errorf("it %s only for the account's own home folder, %s, and HOME is %s", verb, account.HomeDir, home)
	}
	return nil
}
