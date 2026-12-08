// Package content holds the items that show what a tool call changed or printed.
package content

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"github.com/charmbracelet/x/ansi"
	"strconv"
	"strings"
	"unicode/utf8"
)

// The types an Item can have.
const (
	TypeDiff  = "diff"
	TypeText  = "text"
	TypeOther = "other"
)

// TextBudget is the most a text, an old or new text of a diff, or a title encodes to.
const TextBudget = 64 << 10

// MaxIdentifierBytes is the longest tool call identifier passed on unchanged.
const MaxIdentifierBytes = 256

// BoundID returns id, or when it is longer than MaxIdentifierBytes, "chorale-" and the first 32
// hexadecimal digits of its SHA-256 digest. The same id always gives the same result.
func BoundID(id string) string {
	if len(id) <= MaxIdentifierBytes {
		return id
	}
	sum := sha256.Sum256([]byte(id))
	return "chorale-" + hex.EncodeToString(sum[:])[:32]
}

// MaxItems is the most items an event holds.
const MaxItems = 16

// Limit returns the first MaxItems of items, and how many it left out.
func Limit(items []Item) ([]Item, int) {
	if len(items) <= MaxItems {
		return items, 0
	}
	return items[:MaxItems], len(items) - MaxItems
}

// Item is one piece of a tool call's content. Type says which of the other fields apply.
type Item struct {
	Type        string  `json:"type"`
	Path        string  `json:"path,omitempty"`
	OldText     *string `json:"oldText,omitempty"`
	NewText     string  `json:"newText,omitempty"`
	Text        string  `json:"text,omitempty"`
	ContentType string  `json:"contentType,omitempty"`
	Cut         bool    `json:"cut,omitempty"`
}

// MarshalJSON writes the fields an item of its type has, and no others.
func (i Item) MarshalJSON() ([]byte, error) {
	fields := map[string]any{"type": i.Type}
	switch i.Type {
	case TypeDiff:
		fields["path"] = i.Path
		fields["newText"] = i.NewText
		if i.OldText != nil {
			fields["oldText"] = *i.OldText
		}
	case TypeText:
		fields["text"] = i.Text
	case TypeOther:
		fields["contentType"] = i.ContentType
	default:
		return nil, fmt.Errorf("unknown content type %q", i.Type)
	}
	if i.Cut {
		fields["cut"] = true
	}
	return json.Marshal(fields)
}

// Cut returns s itself when its JSON encoding fits budget bytes. Otherwise it returns the start and
// end of s with a line between them saying how many bytes were left out, and true. The tail gets
// three times the room of the head.
func Cut(s string, budget int) (string, bool) {
	if encodedLen(s) <= budget {
		return s, false
	}
	markerFor := func(n int) string { return fmt.Sprintf("\n[Chorale left out %d bytes here.]\n", n) }
	widest := strings.Repeat("9", len(strconv.Itoa(len(s))))
	left, _ := strconv.Atoi(widest)
	room := budget - 2 - (encodedLen(markerFor(left)) - 2)
	headRoom := room / 4
	head := s[:fitting(s, headRoom, false)]
	tail := s[len(s)-fitting(s, room-headRoom, true):]
	return head + markerFor(len(s)-len(head)-len(tail)) + tail, true
}

// fitting returns how many bytes of whole characters, from the start or from the end of s, encode
// to at most room bytes inside the quotes.
func fitting(s string, room int, fromEnd bool) int {
	used, n := 0, 0
	for n < len(s) {
		var w int
		if fromEnd {
			_, w = utf8.DecodeLastRuneInString(s[:len(s)-n])
		} else {
			_, w = utf8.DecodeRuneInString(s[n:])
		}
		var char string
		if fromEnd {
			char = s[len(s)-n-w : len(s)-n]
		} else {
			char = s[n : n+w]
		}
		size := encodedLen(char) - 2
		if used+size > room {
			break
		}
		used += size
		n += w
	}
	return n
}

// encodedLen is the length of s as the service's JSON encoder writes it, with its quotes.
func encodedLen(s string) int {
	data, err := json.Marshal(s)
	if err != nil {
		return len(s) + 2
	}
	return len(data)
}

// PathBudget is the most a diff's path encodes to.
const PathBudget = 4 << 10

// Clean strips s of control characters and then cuts it to budget, so the cut measures what is sent.
func Clean(s string, budget int) (string, bool) {
	return Cut(Strip(s), budget)
}

// Diff returns a diff item with its path, old text and new text cut to their budgets.
func Diff(path string, oldText *string, newText string) Item {
	d := Item{Type: TypeDiff}
	var pathCut, oldCut, newCut bool
	d.Path, pathCut = Clean(path, PathBudget)
	if oldText != nil {
		old, cut := Clean(*oldText, TextBudget)
		d.OldText, oldCut = &old, cut
	}
	d.NewText, newCut = Clean(newText, TextBudget)
	d.Cut = pathCut || oldCut || newCut
	return d
}

// Strip removes every escape sequence from s whole, from its ESC or C1 introducer to its end as
// the x/ansi parser reads it, and then every other C0 and C1 control character except new line
// and tab.
func Strip(s string) string {
	var out strings.Builder
	var state byte
	for rest := sevenBit.Replace(s); rest != ""; {
		seq, _, n, next := ansi.DecodeSequence(rest, state, nil)
		state, rest = next, rest[n:]
		if first, _ := utf8.DecodeRuneInString(seq); first == 0x1b || (first >= 0x80 && first <= 0x9f) {
			continue
		}
		for _, r := range seq {
			if r == '\n' || r == '\t' || !isControl(r) {
				out.WriteRune(r)
			}
		}
	}
	return out.String()
}

// sevenBit writes the C1 introducers that start or end a sequence as the two characters the
// parser reads, because it reads C1 controls only as single bytes, and a string holds them as UTF-8.
var sevenBit = strings.NewReplacer(
	"\u0090", "\x1bP", "\u0098", "\x1bX", "\u009b", "\x1b[", "\u009c", "\x1b\\",
	"\u009d", "\x1b]", "\u009e", "\x1b^", "\u009f", "\x1b_",
)

func isControl(r rune) bool {
	return r < 0x20 || (r >= 0x7f && r <= 0x9f && r != 0x7f)
}
