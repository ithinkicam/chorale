# Quieter screens, a preview

The real phone conversation with one choice at the top: Everyone, One to one, or Just words. The singers and messages are made up, and nothing typed here is sent.

## Try it

```
node preview/just-words/build.js
```

Open `artifacts/just-words/index.html` in a browser. It needs no server. Settings has buttons that make Wren ask for permission, make Rowan need you, stop Wren's usage, and show Wren beside every message.

## The three choices

**Everyone** is the phone page as it is.

**One to one** keeps the singer whose conversation is open, once, beside their name. Their face is at rest: no flushed cheeks and a level mouth, whatever they are doing. The words under it say "Only this singer is on screen. Others are hidden, not shut out." On the other pages, where nobody is kept, it says "Faces are hidden."

**Just words** has no faces, and names the singer's program because there is no hood to show it. The words say "A quieter screen. This conversation is still saved."

## What both quieter choices do

Other portraits, Cami's own portrait, expression captions, the row of working singers, the Green Room link and notes from other singers leave the screen. A hidden note leaves one line saying so, because a reply may refer to it.

The singer's name, the draft, photos, reading position, usage stops, errors and requests stay. A request names the singer, and shows its words once it is opened. A quiet line counts other singers who need Cami. The list of singers is still one tap away under Agents, without faces.

This hides things on one screen. It doesn't make a conversation private. See [what a private conversation can promise](../../docs/research/private-conversation.md).

## What was tried for One to one

- **Beside every message, or once.** Once is suggested. A face beside every reply becomes a column of faces, and pushes the words further apart. Settings switches between the two.
- **Notes from other singers.** The one line from Just words is kept. Removing it altogether would leave replies such as "Rowan says biscuits" with no sign that anyone spoke.
- **The resting face.** It follows Heather's Marlow, and works for every hood and hairstyle.

## How it is made

`build.js` builds the real phone page, then adds three files to a copy of it. `quiet.js` and `quiet.css` are the choice. `invented.js` stands in for the Mac. Nothing in `mobile/` changes, so the live page can't change either. `resting.js` draws the resting face, and the confidant preview uses it too.

The rules that hide things sit together in `quiet.css`, one rule for each kind of thing. The same rules serve both quieter choices.

To use this in the live page, the Mac would need to serve a resting face for each singer.

## Check it

```
node --test preview/just-words/check.js
```

The check plants a different made-up phrase in the message, draft, title, picture name, request and a note. For both quieter choices it looks for them on every view, then removes each hiding rule in turn and expects to fail.
