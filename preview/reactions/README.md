# Small reactions, a preview

Five marks for a message, shown drawn in our pixel style or in plain words. Nell is made up and nothing is sent.

```
node preview/reactions/check.js
```

That builds `artifacts/reactions.html` and checks it. Open the page in a browser. It needs no server.

## The five

- From a singer: picked this up, finished this. The second replaces the first.
- From Cami: read this, said thank you, smiled at this.

Each is a full sentence with a name in front, so it makes sense read aloud. The drawing is hidden from a screen reader, and both looks read the same. None of them says yes, OK or good, because those could pass for approval.

## The rules it shows

- A mark appears under its message. There is no sound, alert, badge or count, and a screen reader isn't interrupted.
- Reacting never starts a turn. The singer gets one line for each of Cami's reactions along with her next message, under a heading that says they are not requests, answers or approval.
- A reaction taken back before then is never mentioned.
- A message has one reaction. A permission request has none and keeps its own buttons.

## Which look

I suggest the words, with the drawing beside them as decoration. The words do all the work, and Just words mode can drop the drawings. A drawing alone would be hard to tell apart at this size.

## Where reactions would be kept

In a small private file for each conversation, beside the Green Room's files on this Mac and outside the project. Each entry holds the message, the reaction, who gave it and when, never the message's words. The page and the next-turn line would look the words up in the conversation.

A reaction belongs to the conversation, not to the terminal or the name, so a new singer in the same seat doesn't inherit it.

## What would have to change

- **A steady ID for each message.** The phone and the Mac need to agree on which message a reaction is under, including after a reload or compaction. This is the first thing to prove for Claude Code, Codex and Antigravity.
- **A place on the phone server to save one.** It would accept only the three reactions that are Cami's, on a message in that conversation, and never press a key.
- **A command for singers**, such as `chorale react finished`. It would mark only the message that started the singer's current turn. Picking up and finishing should stay the singer's choice, because a program going quiet doesn't mean the work is finished.
- **A way to hand over the lines.** Adding them to Cami's message as it is sent works for every program, but only from the phone page and the Mac composer. A hook could cover messages typed in Terminal. Each program's hooks need testing first.
- **Marking lines as handed over** only after the message is accepted, so none is lost or repeated.

## Questions for Cami

- Are these the right three for you, and would you use "read this"?
- Should a singer's marks be optional, or should every singer be asked to leave them?
