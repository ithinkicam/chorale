package content_test

import (
	"testing"

	"github.com/ithinkicam/chorale/internal/content"
)

func TestStrippingRemovesEachKindOfEscapeSequenceWhole(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{"an OSC sequence ended by BEL", "safe\x1b]52;c;ZXZpbA==\atext", "safetext"},
		{"an OSC sequence ended by ST", "a\x1b]0;title\x1b\\b", "ab"},
		{"a CSI sequence", "a\x1b[31mred\x1b[0m", "ared"},
		{"a CSI sequence with colons and several numbers", "a\x1b[38:2::1:2:3;1mb", "ab"},
		{"a CSI sequence that clears the screen", "a\x1b[2Jb", "ab"},
		{"a DCS sequence", "a\x1bPqdata\x1b\\b", "ab"},
		{"a two-byte escape", "a\x1bcb", "ab"},
		{"a C1 introducer of a CSI sequence", "a\u009b31mb", "ab"},
		{"an OSC sequence that never ends", "a\x1b]52;c;xx", "a"},
		{"an escape at the end", "a\x1b", "a"},
		{"a C1 control character", "a\u0085b", "ab"},
		{"a carriage return", "a\r\nb", "a\nb"},
		{"other C0 control characters", "a\x00\x01\x07\x08\x0b\x0c\x0e\x1fb", "ab"},
		{"new lines and tabs", "a\tb\nc", "a\tb\nc"},
		{"text of other scripts and emoji", "é世😀", "é世😀"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := content.Strip(tt.in); got != tt.want {
				t.Errorf("Strip(%q) is %q, want %q", tt.in, got, tt.want)
			}
		})
	}
}

func TestASequenceSplitAcrossTwoChunksLeavesNoControlCharacter(t *testing.T) {
	sequences := []string{
		"safe\x1b]52;c;ZXZpbA==\atext",
		"a\x1b]0;title\x1b\\b",
		"a\x1b[31mred\x1b[0m",
		"a\x1bPqdata\x1b\\b",
		"a\u009b31mb",
	}
	for _, s := range sequences {
		for i := 1; i < len(s); i++ {
			joined := content.Strip(s[:i]) + content.Strip(s[i:])
			for _, r := range joined {
				if r < 0x20 || (r >= 0x7f && r <= 0x9f) {
					t.Errorf("%q split at %d gives %q, which holds control character %U", s, i, joined, r)
				}
			}
		}
	}
}
