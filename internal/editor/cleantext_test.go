package editor

import "testing"

func TestAPasteKeepsBidirectionalControls(t *testing.T) {
	if got := CleanPaste("a\u202eb"); got != "a\u202eb" {
		t.Errorf("CleanPaste gave %q, want the pasted text unchanged", got)
	}
}
