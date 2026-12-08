// Command check-scenarios fails if any OpenSpec scenario, or any behaviour
// in a behaviour list, has no matching test that passed. It reads the go
// test -json output that make test and make e2e write.
//
// Usage:
//
//	go run ./scripts/check-scenarios [-openspec dir] [-behaviour dir] results.json...
package main

import (
	"bytes"
	"flag"
	"fmt"
	"io"
	"os"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout))
}

func run(args []string, out io.Writer) int {
	flags := flag.NewFlagSet("check-scenarios", flag.ContinueOnError)
	dir := flags.String("openspec", "openspec", "the OpenSpec folder to read")
	behaviourDir := flags.String("behaviour", "docs/behaviour", "the folder of behaviour lists to read")
	if err := flags.Parse(args); err != nil {
		return 2
	}
	if flags.NArg() == 0 {
		_, _ = fmt.Fprintln(out, "check-scenarios: give at least one go test -json file")
		return 2
	}

	var data [][]byte
	for _, path := range flags.Args() {
		b, err := os.ReadFile(path) //nolint:gosec // a path the developer passed
		if err != nil {
			_, _ = fmt.Fprintf(out, "check-scenarios: %v\n", err)
			return 2
		}
		data = append(data, b)
	}
	results := func() []io.Reader {
		var readers []io.Reader
		for _, b := range data {
			readers = append(readers, bytes.NewReader(b))
		}
		return readers
	}

	report, err := Check(*dir, results()...)
	if err != nil {
		_, _ = fmt.Fprintf(out, "check-scenarios: %v\n", err)
		return 2
	}
	report.Print(out)

	behaviours, err := CheckBehaviours(*behaviourDir, results()...)
	if err != nil {
		_, _ = fmt.Fprintf(out, "check-scenarios: %v\n", err)
		return 2
	}
	behaviours.PrintAs(out, "behaviours")

	if report.Failed() || behaviours.Failed() {
		return 1
	}
	return 0
}
