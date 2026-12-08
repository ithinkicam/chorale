// Package content holds the items that show what a tool call changed or printed.
package content

import (
	"encoding/json"
	"fmt"
)

// The types an Item can have.
const (
	TypeDiff  = "diff"
	TypeText  = "text"
	TypeOther = "other"
)

// Item is one piece of a tool call's content. Type says which of the other fields apply.
type Item struct {
	Type        string  `json:"type"`
	Path        string  `json:"path,omitempty"`
	OldText     *string `json:"oldText,omitempty"`
	NewText     string  `json:"newText,omitempty"`
	Text        string  `json:"text,omitempty"`
	ContentType string  `json:"contentType,omitempty"`
}

// MarshalJSON writes the fields an item of its type has, and no others.
func (i Item) MarshalJSON() ([]byte, error) {
	fields := map[string]any{"type": i.Type}
	switch i.Type {
	case TypeDiff:
		fields["path"] = i.Path
		fields["newText"] = i.NewText
		if i.OldText != nil {
			fields["oldText"] = *i.OldText
		}
	case TypeText:
		fields["text"] = i.Text
	case TypeOther:
		fields["contentType"] = i.ContentType
	default:
		return nil, fmt.Errorf("unknown content type %q", i.Type)
	}
	return json.Marshal(fields)
}
