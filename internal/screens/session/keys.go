package session

// Key is a key the session screen binds and the state it acts in.
type Key struct {
	Name  string
	State string
}

// The states the keys act in.
const (
	AskingState    = "a permission request is waiting"
	TurnState      = "a turn is running"
	ReaderState    = "the reader is open"
	LongState      = "the transcript is longer than the screen"
	ScrolledState  = "the transcript is scrolled back"
	ToolCallState  = "a tool call has run"
	OpenState      = "a session is open"
	SelectionState = "text is selected in the prompt"
)

// Keys lists the keys the session screen binds, in the spelling of the key table, which is
// docs/keys.md's. The prompt box's keys are the editor's.
var Keys = []Key{
	{"tab", AskingState}, {"esc", TurnState},
	{"1", AskingState}, {"2", AskingState}, {"3", AskingState}, {"4", AskingState}, {"5", AskingState},
	{"6", AskingState}, {"7", AskingState}, {"8", AskingState}, {"9", AskingState},
	{"up", AskingState}, {"down", AskingState}, {"enter", AskingState},
	{"left", ReaderState}, {"right", ReaderState},
	{"pgup", LongState}, {"shift+pgup", LongState},
	{"pgdown", ScrolledState}, {"shift+pgdown", ScrolledState},
	{"ctrl+o", ToolCallState}, {"ctrl+x", OpenState}, {"super+x", SelectionState},
}
