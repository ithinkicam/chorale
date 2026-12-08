package main

import (
	"os"
	"strings"
	"testing"
)

func TestBehaviourListsAreMatchedToPassingTests(t *testing.T) {
	results, err := os.Open("testdata/results.json")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = results.Close() }()

	report, err := CheckBehaviours("testdata/behaviour", results)
	if err != nil {
		t.Fatal(err)
	}
	assertNames(t, "covered", report.Covered, "Passing test")
	assertNames(t, "uncovered", report.Uncovered, "Bulleted behaviour", "Failed test", "No test at all")
	if !report.Failed() {
		t.Error("report.Failed() is false with an uncovered behaviour")
	}
}

func TestAMissingBehaviourFolderHasNoBehaviours(t *testing.T) {
	report, err := CheckBehaviours("testdata/no-such-folder", strings.NewReader(""))
	if err != nil {
		t.Fatal(err)
	}
	if report.Failed() || len(report.Covered) > 0 {
		t.Errorf("report = %+v, want an empty report", report)
	}
}

func TestDuplicateBehaviourNamesFail(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"a.md", "b.md"} {
		if err := os.WriteFile(dir+"/"+name, []byte("1. **Same name.** Twice.\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	report, err := CheckBehaviours(dir, strings.NewReader(`{"Action":"pass","Test":"TestSameName"}`))
	if err != nil {
		t.Fatal(err)
	}
	assertNames(t, "duplicate", report.Duplicates, "Same name", "Same name")
}

func TestTheCommandFailsOnAnUncoveredBehaviour(t *testing.T) {
	var out strings.Builder
	code := run([]string{"-openspec", t.TempDir(), "-behaviour", "testdata/behaviour", "testdata/results.json"}, &out)
	if code != 1 {
		t.Errorf("exit code = %d, want 1", code)
	}
	if !strings.Contains(out.String(), `No passing test: "No test at all"`) {
		t.Errorf("output does not name the uncovered behaviour:\n%s", out.String())
	}
}

func TestBehavioursNotBuiltYetAreListedWithoutFailing(t *testing.T) {
	report, err := CheckBehaviours("testdata/behaviour", strings.NewReader(`{"Action":"pass","Test":"TestPassingTest"}
{"Action":"pass","Test":"TestFailedTest"}
{"Action":"pass","Test":"TestNoTestAtAll"}
{"Action":"pass","Test":"TestBulletedBehaviour"}`))
	if err != nil {
		t.Fatal(err)
	}
	assertNames(t, "not built yet", report.Pending, "Waiting behaviour")
	assertNames(t, "covered", report.Covered, "Bulleted behaviour", "Failed test", "No test at all", "Passing test")
	if report.Failed() {
		t.Errorf("report.Failed() is true with only a behaviour not built yet uncovered: %+v", report.Uncovered)
	}
}
