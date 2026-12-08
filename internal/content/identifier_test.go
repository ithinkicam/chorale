package content_test

import (
	"strings"
	"testing"

	"github.com/ithinkicam/chorale/internal/content"
)

func TestAnIdentifierIsBoundedOnlyOverTheLimit(t *testing.T) {
	atLimit := strings.Repeat("a", content.MaxIdentifierBytes)
	if got := content.BoundID(atLimit); got != atLimit {
		t.Errorf("an identifier of %d bytes came back as %q, want it unchanged", len(atLimit), got)
	}
	over := atLimit + "a"
	got := content.BoundID(over)
	if !strings.HasPrefix(got, "chorale-") || len(got) != len("chorale-")+32 {
		t.Errorf("an identifier of %d bytes came back as %q, want chorale- and 32 digits", len(over), got)
	}
	if again := content.BoundID(over); again != got {
		t.Errorf("the same identifier gave %q and then %q", got, again)
	}
	if other := content.BoundID(atLimit + "b"); other == got {
		t.Errorf("two different identifiers both became %q", got)
	}
}
