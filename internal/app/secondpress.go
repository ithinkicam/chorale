package app

import (
	"strings"

	"github.com/ithinkicam/chorale/internal/service"
)

// secondPress says what choosing the option does, in words that follow "Press N again to", and
// whether choosing it takes a second press.
func secondPress(option service.Option) (string, bool) {
	if strings.HasPrefix(option.ID, "exit-plan-") {
		if option.ID == "exit-plan-bypass" {
			return "bypass permissions for this session.", true
		}
		return "change how this session asks permission.", true
	}
	return "", false
}
