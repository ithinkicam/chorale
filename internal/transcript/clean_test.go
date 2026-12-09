package transcript_test

import (
	"testing"

	"github.com/ithinkicam/chorale/internal/transcript"
)

func TestCleanRemovesEachBidirectionalControl(t *testing.T) {
	controls := map[string]string{
		"U+061C": "\u061c", "U+200E": "\u200e", "U+200F": "\u200f",
		"U+202A": "\u202a", "U+202B": "\u202b", "U+202C": "\u202c", "U+202D": "\u202d", "U+202E": "\u202e",
		"U+2066": "\u2066", "U+2067": "\u2067", "U+2068": "\u2068", "U+2069": "\u2069",
	}
	for name, control := range controls {
		if got := transcript.Clean("rm" + control + " -rf"); got != "rm -rf" {
			t.Errorf("%s was left in: Clean gave %q, want %q", name, got, "rm -rf")
		}
	}
}

func TestCleanKeepsWhatIsNotAControl(t *testing.T) {
	for _, s := range []string{"héllo wörld", "你好 🙂", "  indented\nnext", "\u200d joiner kept: 👩\u200d💻"} {
		if got := transcript.Clean(s); got != s {
			t.Errorf("Clean(%q) is %q, want it unchanged", s, got)
		}
	}
}

func TestCleanRemovesEscapeSequencesAsAPasteDoes(t *testing.T) {
	cases := map[string]struct{ in, want string }{
		"a colour":          {"a\x1b[31mb", "ab"},
		"the clipboard":     {"a\x1b]52;c;ZXZpbA==\x07b", "ab"},
		"a one-byte start":  {"a\u009b31mb", "ab"},
		"a carriage return": {"a\r\nb\rc", "a\nb\nc"},
		"a tab":             {"a\tb", "a    b"},
		"a bell":            {"a\ab", "ab"},
	}
	for name, c := range cases {
		if got := transcript.Clean(c.in); got != c.want {
			t.Errorf("for %s, Clean(%q) is %q, want %q", name, c.in, got, c.want)
		}
	}
}
