package editor

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

const keyHelpPath = "../../docs/keys.md"

var (
	backticked = regexp.MustCompile("`([^`\n]+)`")
	bareKeys   = map[string]bool{
		"left": true, "right": true, "up": true, "down": true, "home": true, "end": true,
		"enter": true, "backspace": true, "delete": true, "tab": true, "esc": true,
	}
)

// keyNames returns every key name in doc given in backticks in the key
// table's own spelling: anything joined with "+", or a bare key such as
// `enter`.
func keyNames(doc string) []string {
	var names []string
	for _, m := range backticked.FindAllStringSubmatch(doc, -1) {
		name := m[1]
		if strings.Contains(name, "+") || bareKeys[name] {
			names = append(names, name)
		}
	}
	return names
}

func keyHelpNames(t *testing.T) []string {
	t.Helper()
	doc, err := os.ReadFile(keyHelpPath)
	if err != nil {
		t.Fatalf("reading the key help: %v", err)
	}
	names := keyNames(string(doc))
	if len(names) == 0 {
		t.Fatalf("%s names no keys in the key table's spelling", keyHelpPath)
	}
	return names
}

func TestEveryBoundKeyIsInTheKeyHelp(t *testing.T) {
	named := map[string]bool{}
	for _, name := range keyHelpNames(t) {
		named[name] = true
	}
	for _, b := range Bindings() {
		for _, key := range b.Keys {
			if !named[key] {
				t.Errorf("the key table binds %q, which %s doesn't name", key, keyHelpPath)
			}
		}
	}
}

func TestEveryKeyInTheKeyHelpIsBound(t *testing.T) {
	names := keyHelpNames(t)
	for _, name := range names {
		if _, ok := Lookup(name); !ok {
			t.Errorf("%s names %q, which the key table doesn't bind", keyHelpPath, name)
		}
	}
}
