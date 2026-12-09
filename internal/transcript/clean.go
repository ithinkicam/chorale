// Package transcript builds what a session screen shows from the session's events.
package transcript

import (
	"strings"

	"github.com/ithinkicam/chorale/internal/editor"
)

var bidirectionalControls = strings.NewReplacer(
	"\u061c", "", "\u200e", "", "\u200f", "",
	"\u202a", "", "\u202b", "", "\u202c", "", "\u202d", "", "\u202e", "",
	"\u2066", "", "\u2067", "", "\u2068", "", "\u2069", "",
)

// Clean returns agent text as it is drawn: cleaned as a paste is, and then without
// the bidirectional controls, which a paste keeps.
func Clean(s string) string {
	return bidirectionalControls.Replace(editor.CleanPaste(s))
}
