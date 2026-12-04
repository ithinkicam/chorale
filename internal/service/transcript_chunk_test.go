package service

import (
	"strings"
	"testing"
)

func TestALastStateLongerThanAChunkIsFound(t *testing.T) {
	message := strings.Repeat("m", 3*backwardChunk/2)
	lines := []string{headerLine, stateLine(1, "starting", ""), stateLine(2, "failed", message)}
	for seq := 3; seq <= 400; seq++ {
		lines = append(lines, replyLine(seq, strings.Repeat("word ", 40)))
	}
	path := writeTranscript(t, lines...)

	sum, err := ReadSummary(path)
	if err != nil {
		t.Fatalf("ReadSummary returned %v, want no error", err)
	}
	if sum.State != StateFailed || sum.Message != message || sum.LastSeq != 400 {
		t.Errorf("the summary is %q at %d with a %d-byte message, want failed at 400 with the %d-byte message", sum.State, sum.LastSeq, len(sum.Message), len(message))
	}
}
