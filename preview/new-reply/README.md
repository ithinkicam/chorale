# When a reply comes, a preview

Three things the open conversation could do when a reply arrives: say "New reply", play a soft sound, or stay quiet. The singer is made up and nothing is sent.

```
node preview/new-reply/check.js
```

That builds `artifacts/new-reply.html` and checks it in the phone's own kind of frame, with a silent stand-in for the voice.

## Where this stands

This is settled: the real page stays quiet when a reply lands in an open conversation, and your phone isn't sent the finished alert while that conversation is in front of you. Requests are unaffected, and quiet hours still hold them until those end. Kit chose quiet. Nothing waits on you.

### What changed last

The question was settled in favour of quiet, and the phone stopped alerting you to a finish you are already looking at.

### An easy way back in

Under “Retired sketches” in this project, open When a reply comes. Pick one of the three choices and press "Send me a pretend reply". Then put the phone down and listen. The reply comes a few seconds later.

Nell is made up and nothing is sent, so you can try it as often as you like. If you ever want one of the other two, any singer can take it from there.

## The rules it shows

- A reply is told two seconds after it lands, or after the last of several. If replies keep coming, it is told after ten.
- It never lands on a reading, or while Cami is in the message box. It comes a second after she is free.
- Starting a reading, or entering the message box, cuts it off.
- With the page out of sight, nothing is told, then or later.
- If the phone refuses to speak or play, the page says so in words on the screen.

`news.js` holds the timing and `sound.js` makes the two notes. The voice is the live page's own reader, `mobile/aloud.js`, on its Automatic setting. A preview can't see the voice Cami chose in Settings.

## Heard once, with VoiceOver or without

A web page can't tell whether VoiceOver is on. So the words have one way out, the phone's own voice, and nothing on the page is marked for VoiceOver to announce. VoiceOver may be in the middle of something else, and then the two can overlap.

## What the page can know

- **A reading by the page:** yes, so it waits.
- **Dictation:** only that she is in the message box, not that the microphone is on.
- **VoiceOver speaking:** no.
- **Silent mode:** no. WebKit's own notes say a sound made this way follows the silent switch. The voice probably does too, but Apple doesn't say.
- **The last tap:** an iPhone allows sound only after one. The button in this preview is that tap. WebKit's source lets a page speak later once a tap has asked for speech, but which version is on her phone isn't known here.

## If the live page ever makes a sound

It would ask for sound on the first tap after it opens. Until then, as when an alert opens the page and she only listens, a reply would come in silence. Coming back to the page may need another tap. Nothing can be heard while the phone is locked, when alerts take over.
