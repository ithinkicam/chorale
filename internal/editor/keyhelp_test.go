package editor

import (
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

const keyHelpPath = "../../docs/keys.md"

var (
	backticked   = regexp.MustCompile("`([^`\n]+)`")
	hyphenated   = regexp.MustCompile(`(?i)^[a-z0-9]+(-[a-z0-9]+)+$`)
	blankLine    = regexp.MustCompile(`\n[ \t]*\n`)
	modifierKeys = map[string]bool{
		"ctrl": true, "control": true, "alt": true, "opt": true, "option": true,
		"shift": true, "super": true, "meta": true, "cmd": true, "command": true, "fn": true,
	}
	bareKeys = func() map[string]bool {
		keys := map[string]bool{}
		for _, k := range []string{
			"left", "right", "up", "down", "home", "end", "pgup", "pgdown",
			"enter", "backspace", "delete", "insert", "tab", "esc", "escape", "space",
		} {
			keys[k] = true
		}
		for n := 1; n <= 12; n++ {
			keys["f"+strconv.Itoa(n)] = true
		}
		return keys
	}()
)

// keyNames returns every key name in doc given in backticks, in any case:
// anything joined with "+", words joined with "-" when one of them is a
// modifier or a key, such as `ctrl-j`, so a misspelling is checked rather
// than skipped, or a bare key such as `enter`.
func keyNames(doc string) []string {
	var names []string
	for _, m := range backticked.FindAllStringSubmatch(doc, -1) {
		if name := m[1]; strings.Contains(name, "+") || hyphenatedKey(name) || bareKeys[strings.ToLower(name)] {
			names = append(names, name)
		}
	}
	return names
}

func hyphenatedKey(span string) bool {
	if !hyphenated.MatchString(span) {
		return false
	}
	for _, word := range strings.Split(strings.ToLower(span), "-") {
		if modifierKeys[word] || bareKeys[word] {
			return true
		}
	}
	return false
}

// unclosedBacktick returns the first paragraph of doc with an odd number of
// backticks.
func unclosedBacktick(doc string) (string, bool) {
	doc = strings.ReplaceAll(doc, "\r\n", "\n")
	for _, paragraph := range blankLine.Split(doc, -1) {
		if strings.Count(paragraph, "`")%2 != 0 {
			return paragraph, true
		}
	}
	return "", false
}

func keyHelpNames(t *testing.T) []string {
	t.Helper()
	doc, err := os.ReadFile(keyHelpPath)
	if err != nil {
		t.Fatalf("reading the key help: %v", err)
	}
	if paragraph, found := unclosedBacktick(string(doc)); found {
		t.Fatalf("a paragraph of %s has an odd number of backticks:\n%s", keyHelpPath, paragraph)
	}
	promptBox, _, _ := strings.Cut(string(doc), "\n## Keys on the session screen")
	names := keyNames(promptBox)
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

func TestKeyNamesCatchesKeysInAnySpelling(t *testing.T) {
	for _, span := range []string{
		"Ctrl-J", "ctrl-1", "shift-f5", "Alt+X", "Enter", "pgup", "pgdown",
		"space", "escape", "insert", "f1", "F12",
		"cmd-z", "Cmd-V", "command-z", "option-b", "opt-up", "control-k", "fn-f1",
	} {
		if got := keyNames("press `" + span + "` here"); len(got) != 1 || got[0] != span {
			t.Errorf("keyNames found %q in `%s`, want it taken as a key name", got, span)
		}
	}
	for _, span := range []string{"make e2e", "md-check", "docs/keys.md", "cmux", "team/key-help", "go-test"} {
		if got := keyNames("run `" + span + "` here"); len(got) != 0 {
			t.Errorf("keyNames took `%s` as the key names %q, want none", span, got)
		}
	}
}

func TestUnclosedBacktickIsFoundAcrossAnyBlankLine(t *testing.T) {
	for _, doc := range []string{
		"one `ctrl+j` here\n\ntwo `ctrl+k here\n\nthree `ctrl+u` here\n",
		"one `ctrl+j` here\r\n\r\ntwo `ctrl+k here\r\n\r\nthree `ctrl+u` here\r\n",
		"one `ctrl+j` here\n \t\ntwo `ctrl+k here\n  \nthree `ctrl+u` here\n",
	} {
		paragraph, found := unclosedBacktick(doc)
		if !found || !strings.Contains(paragraph, "two") || strings.Contains(paragraph, "one") || strings.Contains(paragraph, "three") {
			t.Errorf("unclosedBacktick(%q) = %q, %v, want the paragraph starting \"two\"", doc, paragraph, found)
		}
	}
	if paragraph, found := unclosedBacktick("one `ctrl+j`\n\ntwo `ctrl+k`\n"); found {
		t.Errorf("unclosedBacktick found %q in a page with every backtick closed", paragraph)
	}
}
