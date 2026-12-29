# Chorale

Chorale is a voice-first companion for Herdr. A choir of pixel-art singers lives in the terminal and on the web. Each singer has a conversation, a place to leave notes, and a seat on the edge of the message box.

## Try the web companion

Use Node.js 26 and npm. From the repository root, install dependencies and start the local preview.

```sh
npm ci
cd apps/web
npm ci
npm run dev
```

Open the local URL printed by Vite. The local app opens `/preview` with fictional conversations. The live companion uses a separate Herdr phone server with device grants. Keep deployment settings outside the public tree. See [.env.example](.env.example) for the optional React settings. The server reads process environment variables directly.

## Explore the source

- [React app](apps/web/src) uses TanStack Start, Router and Query.
- [Phone client](mobile) shares conversation code with the [Mac mods](mods).
- [Phone server](scripts/phone-server.js) handles access and delivery.
- [Shared code](shared) includes the choir artwork and conversation logic.

Run `npm test` from the repository root for unit tests. Run `npm run preview` to build the character workshop and open `preview/index.html` in a browser.

## Releases

Main follows deployed features. The earlier Go app remains in Git history.
