package app

import (
	"strings"

	"github.com/ithinkicam/chorale/internal/service"
)

var planWords = map[string]string{
	"auto":         "use auto mode for this session.",
	"bypass":       "bypass permissions for this session.",
	"accept-edits": "accept edits without asking for this session.",
	"default":      "leave auto mode and approve each edit yourself.",
}

// secondPress says what choosing the option does, in words that follow "Press N again to", and
// whether choosing it takes a second press.
func secondPress(option service.Option) (string, bool) {
	if mode, ok := strings.CutPrefix(option.ID, "exit-plan-"); ok {
		if words, ok := planWords[mode]; ok {
			return words, true
		}
		if mode, ok := strings.CutPrefix(mode, "clear-"); ok {
			if words, ok := planWords[mode]; ok {
				return "clear the context, then " + words, true
			}
		}
		return "change how this session asks permission.", true
	}
	if option.Kind == "allow_always" {
		return "stop being asked: " + option.Name, true
	}
	return "", false
}
