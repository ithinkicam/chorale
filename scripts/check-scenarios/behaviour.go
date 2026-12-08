package main

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

var behaviourLine = regexp.MustCompile(`^(?:\d+\.|-) \*\*(.+?)\.\*\*`)

const (
	notBuiltYet   = "## Not built yet"
	pendingReason = "not built yet"
)

// CheckBehaviours reports which numbered behaviours in dir's Markdown files
// the test results cover. A behaviour is a line such as
// "- **Name.** What it means.", and is covered by a passing test or
// subtest of the same name. Behaviours under a "## Not built yet" heading
// are listed as pending and don't fail.
func CheckBehaviours(dir string, results ...io.Reader) (Report, error) {
	behaviours, err := readBehaviours(dir)
	if err != nil {
		return Report{}, err
	}
	outcomes, err := readOutcomes(results)
	if err != nil {
		return Report{}, err
	}

	var report Report
	count := map[string]int{}
	for _, b := range behaviours {
		count[normalise(b.Name)]++
	}
	for _, b := range behaviours {
		if count[normalise(b.Name)] > 1 {
			report.Duplicates = append(report.Duplicates, b)
		}
		switch {
		case b.Reason == pendingReason:
			report.Pending = append(report.Pending, b)
		case outcomes[normalise(b.Name)] == passed:
			report.Covered = append(report.Covered, b)
		default:
			report.Uncovered = append(report.Uncovered, b)
		}
	}
	return report, nil
}

func readBehaviours(dir string) ([]Scenario, error) {
	paths, err := filepath.Glob(filepath.Join(dir, "*.md"))
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(dir); errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	sort.Strings(paths)
	var behaviours []Scenario
	for _, path := range paths {
		data, err := readFile(path)
		if err != nil {
			return nil, err
		}
		inFence, pending := false, false
		for _, line := range strings.Split(data, "\n") {
			trimmed := strings.TrimSpace(line)
			if strings.HasPrefix(trimmed, "```") {
				inFence = !inFence
				continue
			}
			if inFence {
				continue
			}
			if strings.HasPrefix(trimmed, "## ") {
				pending = trimmed == notBuiltYet
			}
			if m := behaviourLine.FindStringSubmatch(trimmed); m != nil {
				b := Scenario{Name: m[1], File: path}
				if pending {
					b.Reason = pendingReason
				}
				behaviours = append(behaviours, b)
			}
		}
	}
	return behaviours, nil
}
