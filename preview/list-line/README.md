# Who needs you, a preview

The real phone list with made-up singers and one idea added: a line at the top that says who needs Cami. Nothing here is live, and nothing is sent.

The live list now has a summary that grew from this. [Open requests](../../docs/phone.md#open-requests) describes it. The sketch hides that summary and shows its own.

## Where this stands

This sketch is let go. The live list of agents grew its own summary from the idea, and its rows stay put. The sketch's own line, which names one singer who needs you and opens that conversation in one tap, was not built.

### What changed last

The useful part moved into the live list, and the rest was set aside.

### An easy way back in

Under “Retired sketches” in this project, open Who needs you. Press "Someone needs you" and watch the line at the top. The singers are made up, so nothing is sent.

## Try it

```
node preview/list-line/build.js
```

Open `artifacts/list-line/index.html` in a browser. It needs no server.

Two buttons at the bottom compare the lists, in place of the usual Agents and Green Room.

- **Stays still** keeps every row in its place and adds the line.
- **Jumps** is how the list used to be. Whoever needs her moves to the top at once, and there is no line.

**Someone needs you** makes a made-up singer need her within about eight seconds, which leaves time to start scrolling or reading. The first one is at the bottom of the list. After three, the same button answers everyone.

## The line

- It says "Fern needs you", or "Fern needs you, and 2 more". With nobody waiting it says "Nobody needs you", so its height never changes.
- A tap opens that singer's conversation. The one it names stays until they are answered, and it never changes under a finger.
- VoiceOver hears each singer once, when the page first learns they need her. Anyone already waiting when the page is first opened isn't said, as the line is there to read.
- A name too long for the line is cut short. "Needs you" is always whole.

## If it goes live

An agent with no conversation on the phone, such as one on another Mac, needs somewhere for the tap to go. The preview has none.

The line should open the same link as the singer's own row. June's row opens `?view=live`, and a link by terminal address could show a different draft.

## How it is made

`build.js` builds the real phone page and changes only a copy. `still.js` keeps the rows in place. `line.js` and `line.css` are the line and the buttons for trying it. The build stops with a message if the part of the list it changes is different. `singers.js` stands in for the Mac.

## Check it

```
node --test preview/list-line/check.js
```
