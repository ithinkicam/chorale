// Command fakeagent is a scripted ACP agent for Chorale's tests. Its one argument is the path of its script.
package main

import (
	"fmt"
	"os"

	"github.com/ithinkicam/chorale/internal/fakeagent"
)

func main() {
	os.Exit(run(os.Args))
}

func run(args []string) int {
	if len(args) > 1 && args[1] == fakeagent.ChildFlag {
		return fakeagent.RunChild(args[2:])
	}
	if len(args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: fakeagent <script>")
		return 2
	}
	script, err := fakeagent.ReadScript(args[1])
	if err != nil {
		fmt.Fprintf(os.Stderr, "fakeagent: %v\n", err)
		return 2
	}
	exe, err := os.Executable()
	if err != nil {
		fmt.Fprintf(os.Stderr, "fakeagent: locating executable: %v\n", err)
		return 2
	}
	opts := fakeagent.Options{Executable: exe, Args: args}
	if err := fakeagent.Serve(script, os.Stdin, os.Stdout, opts); err != nil {
		fmt.Fprintf(os.Stderr, "fakeagent: %v\n", err)
		return 1
	}
	return 0
}
