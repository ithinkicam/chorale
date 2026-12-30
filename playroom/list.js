// Everything in the Playroom. Each thing is one page, made from a file in preview/.
import { readdir } from "node:fs/promises";

export const groups = [
  {
    title: "Things to play with",
    items: [
      {
        name: "nook",
        title: "A nook in the terminal",
        about: "Try the smaller ledge and bookmark a made-up passage for June or the choir. Nothing leaves the sketch.",
        from: "workshop/stand/nook-page.html", build: "./workshop/stand/nook.js", made: "nook.page.html", added: "2026-12-28 13:34",
        face: { name: "June", hood: "codex" },
      },
      {
        name: "stand",
        title: "June’s music stand",
        about: "Try a bare ledge, a nook and a room with Kit. Open the stand to see where June stopped. The words are made up and drafts stay in this sketch until you leave.",
        from: "workshop/stand/page.html", build: "./workshop/stand/build.js", made: "stand.page.html", added: "2026-12-28 13:00",
        face: { name: "June", hood: "codex" },
      },
      {
        name: "samples",
        title: "Call and answer",
        about: "Bring a recording. Play two pieces of it, leave a little silence or let them overlap. Audio stays on this device.",
        from: "samples/page.html", added: "2026-12-24 13:48",
        made: "samples.html",
        face: { name: "Kit", hood: "claude", pose: "working" },
      },
      {
        name: "workshop",
        title: "Animation workshop",
        about: "Swing some stripy socks, one frame at a time. Change the pose, the tempo and what they’re holding.",
        from: "workshop/page.html",
        build: "./workshop/build.js",
        made: "socks.html",
        added: "2026-12-23 13:10",
        face: { name: "June", expression: "delighted" },
      },
      {
        name: "kit",
        title: "Kit, for the record",
        about: "Kit knits in a crab hood and says one line four ways, from deadpan to a wink.",
        from: "gestures/kit.html",
        build: "./gestures/kit.js",
        made: "kit.html",
        added: "2026-12-22 20:02",
        face: { name: "Kit", glasses: false, expression: "deadpan" },
      },
      {
        name: "gestures",
        title: "Little gestures",
        about: "Five small moments: a book, a thought, a visit, a tea break and a question.",
        from: "gestures/page.html",
        build: "./gestures/build.js",
        made: "gestures.html",
        added: "2026-12-22 18:44",
        face: { name: "June", pose: "working" },
      },
      {
        name: "choir",
        title: "Costume Rehearsal",
        about: "A whole choir to dress up. Reroll for new singers, then change their hoods, poses, robes and colours.",
        from: "page.html",
        build: "../scripts/build-preview.js",
        made: "../preview/index.html",
        added: "2026-12-21 14:19",
        face: { name: "Sol", hood: "opencode", pose: "done" },
      },
    ],
  },
  {
    title: "Getting your bearings",
    items: [
      {
        name: "together",
        title: "Who’s on what",
        about: "See what people are doing together, then the same work from one singer’s side. The singers are made up.",
        from: "coming-back/together/page.html",
        build: "./coming-back/together/build.js",
        made: "together.html",
        added: "2026-12-28 13:00",
        face: { name: "Bea", hood: "claude", pose: "working" },
      },
      {
        name: "new-reply",
        title: "When a reply comes",
        about: "Hear what the open conversation could do when a reply arrives. The singer is made up and nothing is sent.",
        from: "new-reply/page.html",
        made: "new-reply.html",
        added: "2026-12-24 07:25",
        face: { name: "Nell", hood: "opencode", pose: "done" },
      },
      {
        name: "list-line",
        title: "Who needs you",
        about: "The list of agents staying still, with one line at the top saying who needs you. The singers are made up.",
        from: "list-line/build.js",
        made: "list-line/index.html",
        added: "2026-12-24 07:14",
        face: { name: "Mina", hood: "codex", pose: "waiting", robe: "Green" },
      },
      {
        name: "choices",
        title: "Yours to choose",
        about: "One place for the choices only you can make. Try answering, putting one away, or saying it your way.",
        from: "choices/page.html",
        made: "choices.html",
        added: "2026-12-23 20:04",
        face: { name: "Theo", hood: "claude", pose: "waiting" },
      },
      {
        name: "coming-back",
        title: "Coming back",
        about: "Return to five made-up singers after hours away, and compare how much each could leave you.",
        from: "coming-back/page.html",
        made: "coming-back.html",
        added: "2026-12-23 19:35",
        face: { name: "Pip", hood: "opencode" },
      },
    ],
  },
  {
    title: "Singers and clothes",
    items: [
      {
        name: "cami",
        title: "Yours to wear and hold",
        about: "Try a few poses and belongings on your own portrait. Your real portrait stays as it is.",
        from: "cami/page.html",
        made: "cami.html",
        added: "2026-12-23 20:49",
        face: { name: "Cami" },
      },
      {
        name: "familiar",
        title: "Still Marlow?",
        about: "See what stays familiar when a singer changes models. Read first, then look.",
        from: "familiar/page.html",
        made: "familiar.html",
        added: "2026-12-23 18:32",
        face: { name: "Max", hood: "codex", expression: "sheepish" },
      },
      {
        name: "robes",
        title: "What singers wear",
        about: "The choir dressed for the whole year, whether they are resting, working, waiting or done. Nothing here changes the real singers.",
        from: "robes/page.html",
        made: "robes.html",
        added: "2026-12-23 18:11",
        face: { name: "Iris", hood: "antigravity", robe: "Red" },
      },
    ],
  },
  {
    title: "Rehearsal sketches",
    items: [
      {
        name: "wall",
        title: "A question on the wall",
        about: "One question at the top of Rehearsal, with the choir’s answers under it. The singers are made up and nothing is sent.",
        from: "wall/page.html",
        made: "wall.html",
        added: "2026-12-24 11:37",
        face: { name: "Bea", hood: "claude", pose: "waiting" },
      },
      {
        name: "reactions",
        title: "Small reactions",
        about: "Five marks for a message, drawn or in plain words. The singer is made up and nothing is sent.",
        from: "reactions/page.html",
        made: "reactions.html",
        added: "2026-12-23 19:32",
        face: { name: "Bea", hood: "claude", expression: "wink", robe: "Red" },
      },
    ],
  },
  {
    title: "How we chose words and names",
    items: [
      {
        name: "confidant",
        title: "Who sits with you?",
        about: "Compare a familiar singer, a calmer older confidant, or only words on the same made-up exchange.",
        from: "confidant/page.html",
        made: "confidant.html",
        added: "2026-12-23 19:41",
        face: { name: "Leon", hood: "antigravity", robe: "Green" },
      },
      {
        name: "just-words",
        title: "One to one, or just words",
        about: "The phone page with everyone, with only the singer you are talking to, or with no faces at all. The people are made up and nothing you type is sent.",
        from: "just-words/build.js",
        made: "just-words/index.html",
        added: "2026-12-23 18:17",
        face: { name: "Agnes" },
      },
    ],
  },
];

export const leftOut = {
  "index.html": "The built copy of page.html, which is in the Playroom as Costume Rehearsal.",
};

/**
 * Every page in a folder of previews, at any depth. A folder without HTML counts
 * by its build, or by all its scripts if nothing in it is called build.js.
 */
export async function pagesIn(folder) {
  const files = (await readdir(folder, { recursive: true })).sort();
  const pages = files.filter((file) => file.endsWith(".html"));
  const inside = (file) => file.slice(0, file.lastIndexOf("/") + 1);
  const covered = (file) => pages.some((page) => page.startsWith(inside(file).split("/")[0] + "/"));
  const scripts = files.filter((file) => file.includes("/") && /\.[cm]?js$/.test(file));
  const builds = scripts.filter((file) => file.endsWith("/build.js"));
  pages.push(...builds.filter((file) => !pages.some((page) => inside(page) === inside(file))));
  return [...pages, ...scripts.filter((file) => !covered(file))].sort();
}

export const unlisted = (pages) => {
  const listed = groups.flatMap((group) => group.items).map((item) => item.from);
  return pages.filter((page) => !listed.includes(page) && !Object.hasOwn(leftOut, page));
};
