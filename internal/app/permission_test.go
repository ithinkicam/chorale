package app_test

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	tea "charm.land/bubbletea/v2"

	"github.com/ithinkicam/chorale/internal/screens/promptbox"
	"github.com/ithinkicam/chorale/internal/service"
	"github.com/ithinkicam/chorale/internal/termtest"
)

// askScript is a fake agent that asks permission for "rm notes.txt", with the options "Yes" and
// "No", and then says "Asked." once it has an answer.
const askScript = `{"prompts": [{"steps": [
	{"permission": {"tool_call": "c1", "title": "rm notes.txt", "kind": "execute", "options": [
		{"id": "yes", "name": "Yes", "kind": "allow_once"},
		{"id": "no", "name": "No", "kind": "reject_once"}]}},
	{"reply": "Asked."}]}]}`

// askingSession opens a session at 60 by 20 with an empty prompt and the agent of script waiting
// for a permission answer, once the request is on screen.
func askingSession(t *testing.T, script string) (*termtest.App, *termtest.Service, string) {
	t.Helper()
	a, svc, id := openSession(t, "", script)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("⚑ Claude asks permission")
	return a, svc, id
}

func TestPermissionPromptAt60Columns(t *testing.T) {
	a, _, _ := askingSession(t, askScript)
	a.WaitForText("⚑ needs you")

	wantLines(t, a, "⚑ Claude asks permission", "rm notes.txt", "1  Yes (allow once)", "2  No (deny once)")
	if !strings.Contains(a.Lines()[2], "⚑ needs you") {
		t.Errorf("the header's third line reads %q, want \"⚑ needs you\"", a.Lines()[2])
	}
}

// twoRequestsScript asks permission for "rm a.txt" without waiting, then holds until the file gate
// exists and asks for "rm b.txt".
func twoRequestsScript(gate string) string {
	return `{"prompts": [{"steps": [
	{"permission": {"tool_call": "c1", "title": "rm a.txt", "no_wait": true, "options": [
		{"id": "yes", "name": "Yes", "kind": "allow_once"},
		{"id": "no", "name": "No", "kind": "reject_once"}]}},
	{"wait_for_file": "` + gate + `"},
	{"permission": {"tool_call": "c2", "title": "rm b.txt", "options": [
		{"id": "yes", "name": "Yes", "kind": "allow_once"},
		{"id": "no", "name": "No", "kind": "reject_once"}]}}]}]}`
}

func TestTwoRequestsAtOnce(t *testing.T) {
	gate := filepath.Join(t.TempDir(), "first-request-seen")
	a, svc, id := openSession(t, "", twoRequestsScript(gate))
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("rm a.txt")
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	a.WaitForText("⚑ Claude asks permission · 1 of 2")

	wantLines(t, a, "rm a.txt")
	wantNoLine(t, a, "rm b.txt")
}

func TestALongOptionNameWraps(t *testing.T) {
	const name = "Yes, and don't ask again for git commit commands in /Users/cami/projects/chorale"
	a, _, _ := askingSession(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "c1", "title": "git commit", "options": [
			{"id": "yes", "name": "Yes", "kind": "allow_once"},
			{"id": "always", "name": "`+name+`", "kind": "allow_always"},
			{"id": "no", "name": "No", "kind": "reject_once"}]}}]}]}`)

	var joined []string
	inOption := false
	for _, line := range a.Lines() {
		text := strings.TrimSpace(line)
		if strings.HasPrefix(text, "2  Yes, and don't ask again") {
			inOption = true
		}
		if inOption {
			joined = append(joined, text)
			if strings.HasSuffix(text, "(allow always)") {
				break
			}
		}
	}
	if got, want := strings.Join(joined, " "), "2  "+name+" (allow always)"; got != want {
		t.Errorf("the option's lines joined read %q, want %q", got, want)
	}
	for _, line := range a.Lines() {
		if w := len([]rune(line)); w > 60 {
			t.Errorf("a row is %d columns wide, over 60: %q", w, line)
		}
	}
}

func TestARequestTakesFocusWhenThePromptIsEmpty(t *testing.T) {
	a, _, _ := askingSession(t, askScript)

	a.WaitForText("▶ 1  Yes (allow once)")
	lines := a.Lines()
	row := -1
	for i, line := range lines {
		if strings.HasPrefix(line, "▶") && strings.Contains(line, "1  Yes (allow once)") {
			row = i
		}
	}
	if row < 0 {
		t.Fatalf("no row showing \"1  Yes (allow once)\" starts with \"▶\":\n%s", a.Text())
	}
	if _, y, visible := a.Screen().Cursor(); !visible || y != row {
		t.Errorf("the cursor is on row %d (visible %v), want row %d, the first option", y+1, visible, row+1)
	}
}

func TestPermissionPromptWithColourOff(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: askScript})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	opts := screen60x20
	opts.NoColor = true
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: opts, Folder: svc.Folder})
	a.WaitForText("✓ ready")
	svc.PromptWithoutWaiting(t, id, "go")

	a.WaitForText("▶ 1  Yes (allow once)")

	for _, code := range regexp.MustCompile(`\x1b\[([0-9;:]*)m`).FindAllStringSubmatch(string(a.Written()), -1) {
		for _, param := range strings.FieldsFunc(code[1], func(r rune) bool { return r == ';' || r == ':' }) {
			if n, _ := strconv.Atoi(param); n >= 30 && n <= 38 || n >= 40 && n <= 48 || n >= 90 && n <= 97 || n >= 100 && n <= 107 {
				t.Errorf("Chorale wrote the colour code %q with colour off", code[0])
			}
		}
	}
	for _, line := range a.Lines() {
		if strings.Contains(line, "1  Yes (allow once)") && !strings.HasPrefix(line, "▶") {
			t.Errorf("the row %q doesn't start with \"▶\"", line)
		}
	}
}

// waitForAnswer waits until the fake agent has received an answer, and returns the option it chose.
func waitForAnswer(t *testing.T, svc *termtest.Service) string {
	t.Helper()
	deadline := time.Now().Add(termtest.DefaultTimeout)
	for {
		for _, answer := range svc.FakeAgentRecord(t).Responses() {
			if option := regexp.MustCompile(`"optionId":"([^"]*)"`).FindStringSubmatch(string(answer.Result)); option != nil {
				return option[1]
			}
		}
		if time.Now().After(deadline) {
			t.Fatal("the fake agent got no answer to its permission request")
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func TestADigitOnAnEmptyPromptAnswersAtOnce(t *testing.T) {
	a, svc, _ := askingSession(t, askScript)
	a.WaitForText("▶ 1  Yes (allow once)")

	a.Type("2")

	if option := waitForAnswer(t, svc); option != "no" {
		t.Errorf("the fake agent was answered %q, want \"no\"", option)
	}
	a.WaitForText("Asked.")
	if text := promptText(t, a.ModelTerm); text != "" {
		t.Errorf("the prompt is %q, want it empty", text)
	}
}

func TestAnsweringWithANumberKey(t *testing.T) {
	a, svc, _ := askingSession(t, askScript)
	a.WaitForText("▶ 1  Yes (allow once)")

	a.Type("2")

	if option := waitForAnswer(t, svc); option != "no" {
		t.Errorf("the fake agent was answered %q, want \"no\"", option)
	}
	a.WaitFor("the request to have gone", func(screen string) bool {
		return strings.Contains(screen, "Asked.") && !strings.Contains(screen, "⚑ Claude asks permission")
	})
}

func TestAnsweringWithTheArrowsAndEnter(t *testing.T) {
	a, svc, _ := askingSession(t, askScript)
	a.WaitForText("▶ 1  Yes (allow once)")

	a.Send(tea.KeyPressMsg{Code: tea.KeyDown})
	a.WaitForText("▶ 2  No (deny once)")
	a.Send(tea.KeyPressMsg{Code: tea.KeyEnter})

	if option := waitForAnswer(t, svc); option != "no" {
		t.Errorf("the fake agent was answered %q, want \"no\"", option)
	}
}

// wantNoAnswer fails if the fake agent has received an answer.
func wantNoAnswer(t *testing.T, svc *termtest.Service) {
	t.Helper()
	if responses := svc.FakeAgentRecord(t).Responses(); len(responses) != 0 {
		t.Errorf("the fake agent has had %d answers, want none: %s", len(responses), responses[0].Result)
	}
}

func TestTheArrowsNeverAnswer(t *testing.T) {
	a, svc, _ := askingSession(t, askScript)
	a.WaitForText("▶ 1  Yes (allow once)")

	for range 5 {
		a.Send(tea.KeyPressMsg{Code: tea.KeyDown})
	}
	a.Send(tea.KeyPressMsg{Code: tea.KeyUp})
	a.WaitForText("▶ 1  Yes (allow once)")

	wantNoAnswer(t, svc)
}

func TestEscDenies(t *testing.T) {
	a, svc, _ := askingSession(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "c1", "title": "rm notes.txt", "options": [
			{"id": "allow", "name": "Allow", "kind": "allow_once"},
			{"id": "always", "name": "Always", "kind": "allow_always"},
			{"id": "deny", "name": "Deny", "kind": "reject_once"}]}}]}]}`)
	a.WaitForText("▶ 1  Allow (allow once)")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEscape})

	if option := waitForAnswer(t, svc); option != "deny" {
		t.Errorf("the fake agent was answered %q, want \"deny\"", option)
	}
}

func TestEscWhenNoOptionRefuses(t *testing.T) {
	a, svc, _ := askingSession(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "c1", "title": "rm notes.txt", "options": [
			{"id": "approve", "name": "Approve", "kind": "allow_once"},
			{"id": "always", "name": "Approve always", "kind": "allow_always"}]}}]}]}`)
	a.WaitForText("▶ 1  Approve (allow once)")

	a.Send(tea.KeyPressMsg{Code: tea.KeyEscape})

	a.WaitForText("This request has no option that refuses.")

	if got, want := statusRows(a), "This request has no option that refuses. Choose one by its number."; got != want {
		t.Errorf("the status rows joined read %q, want %q", got, want)
	}
	wantNoAnswer(t, svc)
}

// statusRows joins the non-blank rows of the prompt box below its label and above its key row with single spaces, which is its status when the prompt is empty.
func statusRows(a *termtest.App) string {
	var rows []string
	inBox := false
	for _, line := range a.Lines() {
		text := strings.TrimSpace(line)
		switch {
		case strings.HasSuffix(text, "Prompt"):
			inBox = true
		case strings.HasPrefix(text, "Enter send"):
			inBox = false
		case inBox && text != "":
			rows = append(rows, text)
		}
	}
	return strings.Join(rows, " ")
}

func TestTheCursorOnTheFocusedOption(t *testing.T) {
	a, _, _ := askingSession(t, askScript)
	a.WaitForText("▶ 1  Yes (allow once)")

	a.Send(tea.KeyPressMsg{Code: tea.KeyDown})

	a.WaitForText("▶ 2  No (deny once)")
	row := -1
	for i, line := range a.Lines() {
		if strings.Contains(line, "2  No (deny once)") {
			row = i
			if !strings.HasPrefix(line, "▶") {
				t.Errorf("the row %q doesn't start with \"▶\"", line)
			}
		}
	}
	if x, y, visible := a.Screen().Cursor(); !visible || y != row || x != 0 {
		t.Errorf("the cursor is at column %d, row %d (visible %v), want the start of row %d", x+1, y+1, visible, row+1)
	}
}

func TestWaitingRequestShownOnOpeningASession(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: askScript})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	svc.PromptWithoutWaiting(t, id, "go")
	svc.WaitForState(t, id, service.StateWaitingForApproval)

	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Folder: svc.Folder})

	a.WaitForText("⚑ Claude asks permission")
	wantLines(t, a, "rm notes.txt")
}

func TestARequestWithdrawnByTheService(t *testing.T) {
	a, svc, id := askingSession(t, askScript)

	svc.StopSession(t, id)

	a.WaitFor("the request to have gone", func(screen string) bool {
		return strings.Contains(screen, "■ stopped") && !strings.Contains(screen, "⚑ Claude asks permission")
	})
}

func TestADiffInThePermissionBox(t *testing.T) {
	a, _, _ := askingSession(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "c1", "title": "Edit notes.txt", "kind": "edit",
			"content": [{"type": "diff", "path": "/p/notes.txt", "oldText": "a\nb\n", "newText": "a\nc\n"}],
			"options": [
				{"id": "yes", "name": "Yes", "kind": "allow_once"},
				{"id": "no", "name": "No", "kind": "reject_once"}]}}]}]}`)

	a.WaitForText("+ c")

	lines := a.Lines()
	if !below(lines, "Edit notes.txt", "- b", "+ c") {
		t.Errorf("below \"Edit notes.txt\" the box doesn't show \"- b\" and then \"+ c\":\n%s", a.Text())
	}
	heading := -1
	for i, line := range lines {
		if strings.Contains(line, "⚑ Claude asks permission") {
			heading = i
		}
		if strings.TrimSpace(line) == "- b" && i < heading {
			t.Errorf("\"- b\" is above the box's heading, want it inside the box")
		}
	}
}

func TestThePlanInAPlanApprovalRequest(t *testing.T) {
	var steps []string
	for i := 1; i <= 12; i++ {
		steps = append(steps, "Step "+strconv.Itoa(i))
	}
	a, _, _ := askingSession(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "c1", "title": "Approve Plan",
			"content": [{"type": "content", "content": {"type": "text", "text": "`+strings.Join(steps, `\n`)+`"}}],
			"options": [
				{"id": "yes", "name": "Yes", "kind": "allow_once"},
				{"id": "no", "name": "No", "kind": "reject_once"}]}}]}]}`)

	a.WaitForText("Ctrl-O shows all")

	wantLines(t, a, "Step 1", "… 8 more lines · Ctrl-O shows all")
	a.Send(ctrlO())
	a.WaitForText("Step 12")
	for _, step := range steps {
		if !hasLine(a, step) {
			t.Errorf("the reader doesn't show %q on a line of its own:\n%s", step, a.Text())
		}
	}
}

func TestACutCommandInThePermissionBox(t *testing.T) {
	a, _, _ := askingSession(t, `{"prompts": [{"steps": [
		{"permission": {"tool_call": "c1", "title": "`+strings.Repeat("&", 100000)+`", "kind": "execute", "options": [
			{"id": "yes", "name": "Yes", "kind": "allow_once"},
			{"id": "no", "name": "No", "kind": "reject_once"}]}}]}]}`)

	a.WaitForText("Chorale received only part of this title.")

	wantLines(t, a, "1  Yes (allow once)", "2  No (deny once)")
	lines := a.Lines()
	heading := -1
	for i, line := range lines {
		if strings.Contains(line, "⚑ Claude asks permission") {
			heading = i
		}
		if strings.Contains(line, "Chorale received only part") && i < heading {
			t.Errorf("the notice is above the box's heading, want it inside the box")
		}
	}
}

func TestTheLabelWhileTheBoxHasFocus(t *testing.T) {
	a, _, _ := askingSession(t, askScript)

	a.WaitForText("▶ 1  Yes (allow once)")

	wantNoLine(t, a, "▸ Prompt")
	wantLines(t, a, "Prompt")
}

func TestTypingWhileARequestWaits(t *testing.T) {
	a, svc, _ := askingSession(t, askScript)
	a.WaitForText("▶ 1  Yes (allow once)")

	a.Send(tea.KeyPressMsg{Code: tea.KeyTab})
	a.WaitForText("▸ Prompt")
	a.Type("and then")

	a.WaitFor("the typed text in the prompt", func(screen string) bool { return strings.Contains(screen, "and then") })
	if text := promptText(t, a.ModelTerm); text != "and then" {
		t.Errorf("the prompt is %q, want \"and then\"", text)
	}
	wantLines(t, a, "⚑ Claude asks permission")
	wantNoLine(t, a, "▶")
	wantNoAnswer(t, svc)
}

// twoRequests opens a session with the two requests of twoRequestsScript on screen, "rm a.txt" first.
func twoRequests(t *testing.T) (*termtest.App, *termtest.Service) {
	t.Helper()
	gate := filepath.Join(t.TempDir(), "first-request-seen")
	a, svc, id := openSession(t, "", twoRequestsScript(gate))
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("rm a.txt")
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	a.WaitForText("⚑ Claude asks permission · 1 of 2")
	return a, svc
}

func TestTheNextRequestAfterAnAnswer(t *testing.T) {
	a, _ := twoRequests(t)
	a.WaitForText("▶ 1  Yes (allow once)")

	a.Type("1")

	a.WaitFor("rm b.txt to take the box", func(screen string) bool {
		return strings.Contains(screen, "rm b.txt") && !strings.Contains(screen, "1 of")
	})
	a.WaitForText("▶ 1  Yes (allow once)")
	wantNoLine(t, a, "rm a.txt")
}

func TestAnAnswerTheServiceRefuses(t *testing.T) {
	svc := termtest.StartService(t, termtest.ServiceOptions{Script: askScript})
	id := svc.StartSession(t)
	svc.WaitForState(t, id, service.StateReady)
	a := termtest.StartApp(t, svc, termtest.AppOptions{Options: screen60x20, Folder: svc.Folder, Proxy: true})
	a.WaitForText("✓ ready")
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("▶ 1  Yes (allow once)")
	a.Proxy.Hold()
	other := svc.Dial(t)
	var waiting struct {
		Approvals []service.Approval `json:"approvals"`
	}
	if err := other.Call(context.Background(), "approvals.list", nil, &waiting); err != nil || len(waiting.Approvals) != 1 {
		t.Fatalf("approvals.list returned %v and %d requests, want one", err, len(waiting.Approvals))
	}
	if err := other.Call(context.Background(), "approvals.answer", map[string]string{"request": waiting.Approvals[0].Request, "option": "no"}, nil); err != nil {
		t.Fatalf("the other client's answer returned %v", err)
	}

	a.Type("1")

	a.WaitForText("The permission request")
	if got := statusRows(a); !strings.HasSuffix(got, "was already answered, cancelled or withdrawn.") {
		t.Errorf("the status rows joined read %q, want the service's message that the request was already answered", got)
	}
	wantLines(t, a, "⚑ Claude asks permission")
	a.Proxy.Release()
	a.WaitFor("the request to have gone", func(screen string) bool {
		return !strings.Contains(screen, "⚑ Claude asks permission")
	})
}

func TestARequestThatArrivesWhileReading(t *testing.T) {
	gate := filepath.Join(t.TempDir(), "reader-open")
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [
		{"tool_call": {"id": "c1", "title": "first", "kind": "other", "status": "completed"}},
		{"wait_for_file": "`+gate+`"},
		{"permission": {"tool_call": "c2", "title": "rm notes.txt", "options": [
			{"id": "yes", "name": "Yes", "kind": "allow_once"},
			{"id": "no", "name": "No", "kind": "reject_once"}]}}]}]}`)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("first")
	a.Send(ctrlO())
	a.WaitForText("Tool call 1 of 1")

	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	svc.WaitForState(t, id, service.StateWaitingForApproval)

	wantNoAnswer(t, svc)
	if !strings.Contains(a.Lines()[0], "Tool call 1 of 1") {
		t.Errorf("the first line reads %q, want the reader still open", a.Lines()[0])
	}
	a.Send(tea.KeyPressMsg{Code: tea.KeyEscape})

	a.WaitForText("▶ 1  Yes (allow once)")
}

// typeLines types "line 1" to "line n" into the prompt, each on a line of its own.
func typeLines(a *termtest.App, n int) {
	for i := 1; i <= n; i++ {
		if i > 1 {
			a.Send(tea.KeyPressMsg{Code: 'j', Mod: tea.ModCtrl})
		}
		a.Type("line " + strconv.Itoa(i))
	}
}

func TestALongCommandAt60By20(t *testing.T) {
	gate := filepath.Join(t.TempDir(), "typed")
	var echoes []string
	for i := 1; i <= 10; i++ {
		echoes = append(echoes, "echo "+strconv.Itoa(i))
	}
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [
		{"wait_for_file": "`+gate+`"},
		{"permission": {"tool_call": "c1", "title": "`+strings.Join(echoes, `\n`)+`", "kind": "execute", "options": [
			{"id": "yes", "name": "Yes", "kind": "allow_once"},
			{"id": "no", "name": "No", "kind": "reject_once"}]}}]}]}`)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("♪ working")
	typeLines(a, 8)
	a.WaitForText("line 8")
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	a.WaitForText("⚑ Claude asks permission")

	wantLines(t, a, "1  Yes (allow once)", "2  No (deny once)", "echo 1", "echo 2", "… 8 more lines · Ctrl-O shows all")
	var promptRows []string
	for _, line := range a.Lines() {
		if text := strings.TrimSpace(line); strings.HasPrefix(text, "line ") {
			promptRows = append(promptRows, text)
		}
	}
	if strings.Join(promptRows, ",") != "line 7,line 8" {
		t.Errorf("the prompt box shows the rows %q, want line 7 and line 8", promptRows)
	}
	wantLines(t, a, "6 lines above")
	lines := a.Lines()
	if len(lines) != 20 {
		t.Errorf("the screen has %d rows, want 20", len(lines))
	}
	if x, y, visible := a.Screen().Cursor(); !visible || !strings.HasPrefix(strings.TrimSpace(lines[y]), "line 8") || x != promptbox.Indent+len("line 8") {
		t.Errorf("the cursor is at column %d, row %d (visible %v), want it after \"line 8\"", x+1, y+1, visible)
	}
	for _, line := range lines {
		if w := len([]rune(line)); w > 60 {
			t.Errorf("a row is %d columns wide, over 60: %q", w, line)
		}
	}
}

func TestThePromptShrinksWhileARequestWaits(t *testing.T) {
	gate := filepath.Join(t.TempDir(), "typed")
	a, svc, id := openSession(t, "", `{"prompts": [{"steps": [
		{"wait_for_file": "`+gate+`"},
		{"permission": {"tool_call": "c1", "title": "rm notes.txt", "options": [
			{"id": "yes", "name": "Yes", "kind": "allow_once"},
			{"id": "no", "name": "No", "kind": "reject_once"}]}},
		{"pause": "5s"}]}]}`)
	svc.PromptWithoutWaiting(t, id, "go")
	a.WaitForText("♪ working")
	typeLines(a, 8)
	a.WaitForText("line 8")
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	a.WaitForText("⚑ Claude asks permission")

	if rows := promptRowCount(a); rows != 2 {
		t.Errorf("while the request waits the prompt box shows %d text rows, want 2", rows)
	}
	other := svc.Dial(t)
	var waiting struct {
		Approvals []service.Approval `json:"approvals"`
	}
	if err := other.Call(context.Background(), "approvals.list", nil, &waiting); err != nil || len(waiting.Approvals) != 1 {
		t.Fatalf("approvals.list returned %v and %d requests, want one", err, len(waiting.Approvals))
	}
	if err := other.Call(context.Background(), "approvals.answer", map[string]string{"request": waiting.Approvals[0].Request, "option": "yes"}, nil); err != nil {
		t.Fatalf("the other client's answer returned %v", err)
	}

	a.WaitFor("the request to have gone and the prompt to be whole", func(screen string) bool {
		return !strings.Contains(screen, "⚑ Claude asks permission") && strings.Contains(screen, "line 1")
	})
	if rows := promptRowCount(a); rows != 8 {
		t.Errorf("after the request has gone the prompt box shows %d text rows, want 8", rows)
	}
}

// promptRowCount counts the rows of the screen that show "line N" text.
func promptRowCount(a *termtest.App) int {
	n := 0
	for _, line := range a.Lines() {
		if strings.HasPrefix(strings.TrimSpace(line), "line ") {
			n++
		}
	}
	return n
}

func TestAWithdrawnRequestClosesTheReader(t *testing.T) {
	a, svc, id := askingSession(t, askScript)
	a.Send(ctrlO())
	a.WaitForText("Tool call 1 of 1")

	svc.StopSession(t, id)

	a.WaitFor("the session to be back", func(screen string) bool { return strings.Contains(screen, "■ stopped") })
	a.Type("abc")
	a.WaitFor("the typed text", func(screen string) bool { return strings.Contains(screen, "abc") })
	if text := promptText(t, a.ModelTerm); text != "abc" {
		t.Errorf("the prompt is %q, want \"abc\"", text)
	}
}

// optionsScript asks permission for "rm notes.txt" with the given option names, all allow_once.
func optionsScript(names ...string) string {
	var options []string
	for i, name := range names {
		options = append(options, `{"id": "o`+strconv.Itoa(i+1)+`", "name": "`+name+`", "kind": "allow_once"}`)
	}
	return `{"prompts": [{"steps": [{"permission": {"tool_call": "c1", "title": "rm notes.txt", "kind": "execute", "options": [` +
		strings.Join(options, ",") + `]}}]}]}`
}

func hasLineWith(a *termtest.App, prefix, suffix string) bool {
	for _, line := range a.Lines() {
		if strings.HasPrefix(line, prefix) && strings.HasSuffix(strings.TrimRight(line, " "), suffix) {
			return true
		}
	}
	return false
}

func TestManyOptionsAt60By20(t *testing.T) {
	var names []string
	for i := 1; i <= 14; i++ {
		names = append(names, "Option "+strconv.Itoa(i))
	}
	a, svc, _ := askingSession(t, optionsScript(names...))
	a.WaitForText("▶ 1  Option 1 (allow once)")
	if !hasLineWith(a, "↓", "more options") {
		t.Errorf("before the keys no line starts with \"↓\" and ends with \"more options\":\n%s", a.Text())
	}

	a.Send(tea.KeyPressMsg{Code: tea.KeyUp})
	for range 13 {
		a.Send(tea.KeyPressMsg{Code: tea.KeyDown})
	}

	a.WaitForText("▶ 14  Option 14 (allow once)")
	row := -1
	for i, line := range a.Lines() {
		if strings.HasPrefix(line, "▶") && strings.Contains(line, "14  Option 14 (allow once)") {
			row = i
		}
		if w := len([]rune(line)); w > 60 {
			t.Errorf("a row is %d columns wide, over 60: %q", w, line)
		}
	}
	if _, y, visible := a.Screen().Cursor(); !visible || y != row {
		t.Errorf("the cursor is on row %d (visible %v), want the focused option's row %d:\n%s", y, visible, row, a.Text())
	}
	if !hasLineWith(a, "↑", "more options") {
		t.Errorf("after the keys no line starts with \"↑\" and ends with \"more options\":\n%s", a.Text())
	}
	wantNoAnswer(t, svc)
}

func TestANumberKeyForAnOptionOutOfSightMovesFocusToIt(t *testing.T) {
	var names []string
	for i := 1; i <= 14; i++ {
		names = append(names, "Option "+strconv.Itoa(i))
	}
	a, svc, _ := askingSession(t, optionsScript(names...))
	a.WaitForText("↓")
	a.WaitForText("▶ 1  Option 1 (allow once)")

	a.Type("9")

	a.WaitForText("▶ 9  Option 9 (allow once)")
	wantNoAnswer(t, svc)
	a.Type("9")
	if option := waitForAnswer(t, svc); option != "o9" {
		t.Errorf("the fake agent was answered %q, want \"o9\"", option)
	}
}

func TestAVeryLongOptionAt60By20(t *testing.T) {
	long := strings.TrimSpace(strings.Repeat("allow every kind of change ", 55)) + " stop"
	a, _, _ := askingSession(t, optionsScript(long, "Skip it"))

	a.WaitForText("Ctrl-O shows it in full")

	for _, line := range a.Lines() {
		if w := len([]rune(line)); w > 60 {
			t.Errorf("a row is %d columns wide, over 60: %q", w, line)
		}
	}
	a.Send(ctrlO())
	a.WaitForText("Tool call 1 of 1")
	a.Send(tea.KeyPressMsg{Code: tea.KeyPgDown})
	a.Send(tea.KeyPressMsg{Code: tea.KeyPgDown})
	a.WaitForText("stop")
}
