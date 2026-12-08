package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"unicode"
)

// Scenario is one "#### Scenario:" in a spec.
type Scenario struct {
	Name        string
	File        string
	Requirement string
	Reason      string
}

// Report sorts every scenario into covered, uncovered and checked by hand.
type Report struct {
	Covered, Uncovered, ByHand []Scenario
	Duplicates                 []Scenario
	Pending                    []Scenario
	Skipped                    []Skip
}

// Failed reports whether any scenario is uncovered.
func (r Report) Failed() bool { return len(r.Uncovered) > 0 || len(r.Duplicates) > 0 }

// Print writes the report for a person to read.
func (r Report) Print(w io.Writer) { r.PrintAs(w, "scenarios") }

// PrintAs writes the report, calling the items it counts by noun.
func (r Report) PrintAs(w io.Writer, noun string) {
	for _, s := range r.Skipped {
		_, _ = fmt.Fprintf(w, "Skipped %q in %s, because change %s %s it\n", s.Requirement, s.File, s.Change, s.Verb)
	}
	for _, s := range r.Duplicates {
		_, _ = fmt.Fprintf(w, "Duplicate scenario name: %q in %s\n", s.Name, s.File)
	}
	for _, s := range r.ByHand {
		_, _ = fmt.Fprintf(w, "Checked by hand: %q in %s, because %s\n", s.Name, s.File, s.Reason)
	}
	for _, s := range r.Pending {
		_, _ = fmt.Fprintf(w, "Not built yet: %q in %s\n", s.Name, s.File)
	}
	for _, s := range r.Uncovered {
		_, _ = fmt.Fprintf(w, "No passing test: %q in %s\n", s.Name, s.File)
	}
	_, _ = fmt.Fprintf(w, "%d %s covered, %d checked by hand, %d not built yet, %d with no passing test.\n",
		len(r.Covered), noun, len(r.ByHand), len(r.Pending), len(r.Uncovered))
}

const (
	scenarioPrefix = "#### Scenario:"
	byHandPrefix   = "- **Checked by hand:**"
)

// Check reads the scenarios in openspecDir/specs and in each open change
// under openspecDir/changes, and reports which the test results cover.
// A main-spec requirement that an open change removes or replaces is
// skipped, and the change's own copy is checked instead.
func Check(openspecDir string, results ...io.Reader) (Report, error) {
	scenarios, err := readScenarios(openspecDir)
	if err != nil {
		return Report{}, err
	}
	outcomes, err := readOutcomes(results)
	if err != nil {
		return Report{}, err
	}

	skips, err := replaced(openspecDir)
	if err != nil {
		return Report{}, err
	}
	skipped := map[[2]string]bool{}
	for _, s := range skips {
		skipped[[2]string{s.File, s.Requirement}] = true
	}

	report := Report{Skipped: skips}
	report.Duplicates = duplicates(openspecDir, scenarios)
	for _, s := range scenarios {
		switch {
		case skipped[[2]string{s.File, s.Requirement}]:
			continue
		case s.Reason != "":
			report.ByHand = append(report.ByHand, s)
		case outcomes[normalise(s.Name)] == passed:
			report.Covered = append(report.Covered, s)
		default:
			report.Uncovered = append(report.Uncovered, s)
		}
	}
	return report, nil
}

func readScenarios(openspecDir string) ([]Scenario, error) {
	archive := filepath.Join(openspecDir, "changes", "archive")
	var scenarios []Scenario
	for _, root := range []string{filepath.Join(openspecDir, "specs"), filepath.Join(openspecDir, "changes")} {
		err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			if err != nil {
				return err
			}
			if d.IsDir() && path == archive {
				return filepath.SkipDir
			}
			if d.IsDir() || filepath.Ext(path) != ".md" || !slices.Contains(strings.Split(filepath.ToSlash(path), "/"), "specs") {
				return nil
			}
			found, err := scenariosIn(path)
			scenarios = append(scenarios, found...)
			return err
		})
		if err != nil {
			return nil, err
		}
	}
	sort.SliceStable(scenarios, func(i, j int) bool { return scenarios[i].File < scenarios[j].File })
	return scenarios, nil
}

func scenariosIn(path string) ([]Scenario, error) {
	data, err := readFile(path)
	if err != nil {
		return nil, err
	}
	var scenarios []Scenario
	current := -1
	requirement := ""
	inFence := false
	for _, line := range strings.Split(data, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "```") {
			inFence = !inFence
			continue
		}
		if inFence {
			continue
		}
		if name, ok := requirementName(trimmed); ok {
			requirement = name
		} else if strings.HasPrefix(trimmed, "## ") {
			requirement = ""
		}
		switch {
		case strings.HasPrefix(trimmed, scenarioPrefix):
			name := strings.TrimSpace(strings.TrimPrefix(trimmed, scenarioPrefix))
			scenarios = append(scenarios, Scenario{Name: name, File: path, Requirement: requirement})
			current = len(scenarios) - 1
		case strings.HasPrefix(trimmed, "#"):
			current = -1
		case current >= 0 && strings.HasPrefix(trimmed, byHandPrefix):
			scenarios[current].Reason = strings.TrimSpace(strings.TrimPrefix(trimmed, byHandPrefix))
		}
	}
	return scenarios, nil
}

type outcome int

const (
	unknown outcome = iota
	passed
	notPassed
)

type event struct {
	Action string
	Test   string
}

// readOutcomes maps each normalised test and subtest name to whether it
// passed. Any failure or skip under a name outweighs a pass.
func readOutcomes(results []io.Reader) (map[string]outcome, error) {
	outcomes := map[string]outcome{}
	for _, r := range results {
		scanner := bufio.NewScanner(r)
		scanner.Buffer(make([]byte, 0, 64*1024), 16*1024*1024)
		for scanner.Scan() {
			line := scanner.Bytes()
			if len(line) == 0 || line[0] != '{' {
				continue
			}
			var e event
			if err := json.Unmarshal(line, &e); err != nil {
				return nil, fmt.Errorf("reading test results: %w", err)
			}
			if e.Test == "" {
				continue
			}
			var result outcome
			switch e.Action {
			case "pass":
				result = passed
			case "fail", "skip":
				result = notPassed
			default:
				continue
			}
			for _, segment := range strings.Split(e.Test, "/") {
				name := normalise(segment)
				if outcomes[name] != notPassed {
					outcomes[name] = result
				}
			}
		}
		if err := scanner.Err(); err != nil {
			return nil, fmt.Errorf("reading test results: %w", err)
		}
	}
	return outcomes, nil
}

// normalise turns a scenario or test name into the form names are matched
// in: a leading Go "Test" removed, only letters and digits kept, all in lower case.
func normalise(name string) string {
	if rest, ok := strings.CutPrefix(name, "Test"); ok {
		if rest == "" || unicode.IsUpper(rune(rest[0])) || unicode.IsDigit(rune(rest[0])) || rest[0] == '_' {
			name = rest
		}
	}
	var b strings.Builder
	for _, r := range name {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(unicode.ToLower(r))
		}
	}
	return b.String()
}

// duplicates finds scenarios that share a name within the main specs or
// within one change. A change may repeat the main specs' scenarios, because
// a modified requirement is restated in full.
func duplicates(openspecDir string, scenarios []Scenario) []Scenario {
	key := func(s Scenario) string { return scope(openspecDir, s.File) + "\x00" + normalise(s.Name) }
	count := map[string]int{}
	for _, s := range scenarios {
		count[key(s)]++
	}
	var out []Scenario
	for _, s := range scenarios {
		if count[key(s)] > 1 {
			out = append(out, s)
		}
	}
	return out
}

func scope(openspecDir, file string) string {
	rel, err := filepath.Rel(openspecDir, file)
	if err != nil {
		return file
	}
	parts := strings.Split(filepath.ToSlash(rel), "/")
	if len(parts) > 1 && parts[0] == "changes" {
		return "changes/" + parts[1]
	}
	return "specs"
}
