// Command chorale is a voice-first terminal workbench for coding agents.
package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	tea "charm.land/bubbletea/v2"
	"github.com/charmbracelet/colorprofile"

	"github.com/ithinkicam/chorale/internal/app"
	"github.com/ithinkicam/chorale/internal/theme"
	"github.com/ithinkicam/chorale/internal/version"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	if len(args) > 0 && args[0] == "serve" {
		return runServe(args[1:], stderr)
	}
	if len(args) > 0 && args[0] == "service" {
		return runService(args[1:], stdout, stderr)
	}
	flags := flag.NewFlagSet("chorale", flag.ContinueOnError)
	flags.SetOutput(stderr)
	showVersion := flags.Bool("version", false, "print the version and exit")
	adapter := flags.String("adapter", "", "the absolute path of the adapter executable, for starting the service")
	claude := flags.String("claude", "", "the absolute path of the claude command, for starting the service")
	themeName := flags.String("theme", theme.TerminalName, "the theme: "+strings.Join(theme.Names(), " or "))
	if err := flags.Parse(args); err != nil {
		return 2
	}
	chosen, ok := theme.ByName(*themeName)
	if !ok {
		_, _ = fmt.Fprintf(stderr, "chorale: unknown theme %q, the themes are %s\n", *themeName, strings.Join(theme.Names(), " and "))
		return 2
	}

	if *showVersion {
		if _, err := fmt.Fprintf(stdout, "chorale %s\n", version.Version); err != nil {
			return 1
		}
		return 0
	}

	folder, err := os.Getwd()
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "chorale: %v\n", err)
		return 1
	}
	home, err := os.UserHomeDir()
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "chorale: %v\n", err)
		return 1
	}
	executable, err := os.Executable()
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "chorale: %v\n", err)
		return 1
	}
	for _, f := range []struct{ name, value string }{{"--adapter", *adapter}, {"--claude", *claude}} {
		if f.value != "" && !filepath.IsAbs(f.value) {
			_, _ = fmt.Fprintf(stderr, "chorale: %s needs an absolute path, not %q\n", f.name, f.value)
			return 2
		}
	}
	if *adapter == "" {
		*adapter = defaultAdapter(home, executable)
	}
	if *claude == "" {
		*claude = defaultClaude(home)
	}
	config := app.Config{
		Folder:  folder,
		Socket:  filepath.Join(serviceDir(home), "serve.sock"),
		Theme:   chosen,
		Starter: serviceStarter{executable: executable, adapter: *adapter, claude: *claude},
	}
	var options []tea.ProgramOption
	if chosen.Name == theme.ContrastName && os.Getenv("NO_COLOR") == "" {
		options = append(options, tea.WithColorProfile(colorprofile.TrueColor))
	}
	if _, err := tea.NewProgram(app.New(config), options...).Run(); err != nil {
		_, _ = fmt.Fprintf(stderr, "chorale: %v\n", err)
		return 1
	}
	return 0
}
