package content_test

import (
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/content"
)

func TestADiffThatFitsIsNotCut(t *testing.T) {
	old := "a\n"
	d := content.Diff("/p/notes.txt", &old, "b\n")

	if d.Cut || d.Path != "/p/notes.txt" || d.OldText == nil || *d.OldText != "a\n" || d.NewText != "b\n" {
		t.Errorf("the diff is %+v, want it unchanged and not cut", d)
	}
}

func TestADiffsPathAndTextsAreCutToTheirBudgets(t *testing.T) {
	old := strings.Repeat("<", 200000)
	d := content.Diff("/"+strings.Repeat("p", 10000), &old, strings.Repeat(" ", 200000))

	if !d.Cut {
		t.Error("the diff was not marked cut")
	}
	if size := encodedSize(t, d.Path); size > content.PathBudget || size < content.PathBudget-40 {
		t.Errorf("the path encodes to %d bytes, want just under %d", size, content.PathBudget)
	}
	if size := encodedSize(t, *d.OldText); size > content.TextBudget {
		t.Errorf("the old text encodes to %d bytes, want at most %d", size, content.TextBudget)
	}
	if size := encodedSize(t, d.NewText); size > content.TextBudget {
		t.Errorf("the new text encodes to %d bytes, want at most %d", size, content.TextBudget)
	}
}

func TestADiffIsCutWhenOnlyItsNewTextIsTooLong(t *testing.T) {
	d := content.Diff("/p/a", nil, strings.Repeat("x", 100000))

	if !d.Cut || d.OldText != nil {
		t.Errorf("the diff is cut %v with old text %v, want cut and no old text", d.Cut, d.OldText)
	}
}
