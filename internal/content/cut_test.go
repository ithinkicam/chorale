package content_test

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/ithinkicam/chorale/internal/content"
)

const textBudget = 64 << 10

func encodedSize(t *testing.T, s string) int {
	t.Helper()
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatalf("encoding %q: %v", s, err)
	}
	return len(data)
}

func lines(n int) string {
	var b strings.Builder
	for i := 1; i <= n; i++ {
		if i > 1 {
			b.WriteByte('\n')
		}
		fmt.Fprintf(&b, "line %d", i)
	}
	return b.String()
}

func TestAStringThatFitsIsKeptWhole(t *testing.T) {
	exact := strings.Repeat("a", textBudget-2)
	if got, cut := content.Cut(exact, textBudget); got != exact || cut {
		t.Errorf("a string encoded in exactly the budget came back cut: %v, %d bytes", cut, len(got))
	}
	over := exact + "a"
	if got, cut := content.Cut(over, textBudget); !cut || got == over {
		t.Errorf("a string one byte over the budget came back whole: cut %v", cut)
	}
}

func TestACutStringKeepsItsStartAndEndAroundAMarker(t *testing.T) {
	s := lines(20000)

	got, cut := content.Cut(s, textBudget)

	if !cut {
		t.Fatal("a string of 20,000 lines was not cut")
	}
	if size := encodedSize(t, got); size > textBudget {
		t.Errorf("the cut string encodes to %d bytes, want at most %d", size, textBudget)
	}
	if !strings.HasPrefix(got, "line 1\n") || !strings.HasSuffix(got, "line 20000") {
		t.Errorf("the cut string starts %q and ends %q, want it to keep the start and the end", got[:10], got[len(got)-12:])
	}
	parts := strings.Split(got, "\n")
	var marker string
	for _, p := range parts {
		if strings.HasPrefix(p, "[Chorale left out ") {
			marker = p
		}
	}
	if !strings.HasSuffix(marker, " bytes here.]") {
		t.Fatalf("the cut string has no marker line: %q", got)
	}
	var left int
	if _, err := fmt.Sscanf(marker, "[Chorale left out %d bytes here.]", &left); err != nil {
		t.Fatalf("reading the marker %q: %v", marker, err)
	}
	kept := len(got) - len("\n"+marker+"\n")
	if left != len(s)-kept {
		t.Errorf("the marker says %d bytes were left out, want %d", left, len(s)-kept)
	}
}

func TestTheTailOfACutStringGetsThreeTimesTheHeadsRoom(t *testing.T) {
	got, _ := content.Cut(strings.Repeat("x", 300000), textBudget)

	head, tail, _ := strings.Cut(got, "\n[Chorale left out")
	tail = tail[strings.Index(tail, "\n")+1:]
	if diff := len(tail) - 3*len(head); diff < -3 || diff > 3 {
		t.Errorf("the head is %d bytes and the tail %d, want the tail three times the head", len(head), len(tail))
	}
}

func TestEscapedCharactersAreCutAtTheirEncodedSize(t *testing.T) {
	for _, c := range []string{"<", " ", "\x01", "&"} {
		s := strings.Repeat(c, 200000)

		got, cut := content.Cut(s, textBudget)

		size := encodedSize(t, got)
		if !cut || size > textBudget || size < textBudget-40 {
			t.Errorf("%q: cut %v, encodes to %d bytes, want cut and between %d and %d", c, cut, size, textBudget-40, textBudget)
		}
	}
}

func TestACharacterIsNeverSplitWhenACutStringIsMadeOfMultibyteCharacters(t *testing.T) {
	for _, c := range []string{"é", "世", "😀"} {
		got, cut := content.Cut(strings.Repeat(c, 100000), textBudget)

		if !cut || !utf8.ValidString(got) || strings.ContainsRune(got, utf8.RuneError) {
			t.Errorf("%q: cut %v, valid %v, want a cut string of whole characters", c, cut, utf8.ValidString(got))
		}
		if size := encodedSize(t, got); size > textBudget {
			t.Errorf("%q: the cut string encodes to %d bytes, want at most %d", c, size, textBudget)
		}
	}
}
