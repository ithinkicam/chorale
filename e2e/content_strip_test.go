package e2e

import (
	"testing"

	"github.com/ithinkicam/chorale/internal/service"
)

func TestEscapeSequencesInAReplyAreStripped(t *testing.T) {
	raw := "safe\x1b]52;c;ZXZpbA==\atext\x1b[31mred\u0085\rend\tok\nnext"
	_, c, id := readySession(t, `{"prompts": [{"steps": [{"reply": `+scriptString(t, raw)+`}]}]}`)

	mustPrompt(t, c, id, "go")

	reply := waitForKind(t, c, service.KindReply)
	if want := "safetextredend\tok\nnext"; reply.Text != want {
		t.Errorf("the reply is %q, want %q", reply.Text, want)
	}
}
