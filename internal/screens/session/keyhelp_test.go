package session

import (
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
)

const (
	keyHelpPath    = "../../../docs/keys.md"
	sessionHeading = "\n## Keys on the session screen"
)

var backticked = regexp.MustCompile("`([^`\n]+)`")

// sessionSection returns the part of the key help under "Keys on the session screen".
func sessionSection(t *testing.T) string {
	t.Helper()
	doc, err := os.ReadFile(keyHelpPath)
	if err != nil {
		t.Fatalf("reading the key help: %v", err)
	}
	_, section, found := strings.Cut(string(doc), sessionHeading)
	if !found {
		t.Fatalf("%s has no section headed %q", keyHelpPath, strings.TrimSpace(sessionHeading))
	}
	if next := strings.Index(section, "\n## "); next >= 0 {
		section = section[:next]
	}
	return section
}

func TestEveryKeyOnTheSessionScreenIsInTheKeyHelp(t *testing.T) {
	named := map[string]bool{}
	for _, m := range backticked.FindAllStringSubmatch(sessionSection(t), -1) {
		named[m[1]] = true
	}
	for _, key := range Keys {
		if !named[key.Name] {
			t.Errorf("the session screen's key table binds %q, which the section on the session screen in %s doesn't name", key.Name, keyHelpPath)
		}
	}
}

func TestEveryKeyInTheSessionScreenSectionIsBound(t *testing.T) {
	for _, m := range backticked.FindAllStringSubmatch(sessionSection(t), -1) {
		if !slices.ContainsFunc(Keys, func(k Key) bool { return k.Name == m[1] }) {
			t.Errorf("the section on the session screen in %s names %q, which the session screen's key table doesn't bind", keyHelpPath, m[1])
		}
	}
}
