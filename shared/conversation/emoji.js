// The short names agents write now and then, as on GitHub and Slack. Emoji
// written as themselves need nothing. An unknown name stays as written.
const names = {
  "+1": "👍", thumbsup: "👍", "-1": "👎", thumbsdown: "👎", tada: "🎉", rocket: "🚀", sparkles: "✨",
  white_check_mark: "✅", heavy_check_mark: "✔️", x: "❌", warning: "⚠️", rotating_light: "🚨",
  bulb: "💡", memo: "📝", pencil: "📝", bug: "🐛", wrench: "🔧", hammer: "🔨", gear: "⚙️",
  lock: "🔒", unlock: "🔓", key: "🔑", mag: "🔍", eyes: "👀", fire: "🔥", zap: "⚡", star: "⭐",
  star2: "🌟", heart: "❤️", purple_heart: "💜", blue_heart: "💙", green_heart: "💚", yellow_heart: "💛",
  orange_heart: "🧡", two_hearts: "💕", smile: "😄", smiley: "😃", grin: "😁", blush: "😊", wink: "😉",
  joy: "😂", laughing: "😆", thinking: "🤔", cry: "😢", sob: "😭", sweat_smile: "😅", sunglasses: "😎",
  heart_eyes: "😍", hugs: "🤗", hugging_face: "🤗", wave: "👋", clap: "👏", pray: "🙏", raised_hands: "🙌",
  ok_hand: "👌", muscle: "💪", point_right: "👉", point_left: "👈", point_up: "☝️", point_down: "👇",
  package: "📦", books: "📚", book: "📖", link: "🔗", pushpin: "📌", calendar: "📅", clock1: "🕐",
  hourglass: "⌛", stopwatch: "⏱️", email: "📧", bell: "🔔", speech_balloon: "💬", art: "🎨",
  musical_note: "🎵", notes: "🎶", microphone: "🎤", christmas_tree: "🎄", gift: "🎁", santa: "🎅",
  snowflake: "❄️", snowman: "⛄", sunny: "☀️", rainbow: "🌈", coffee: "☕", tea: "🍵", cake: "🍰",
  cookie: "🍪", crab: "🦀", cat: "🐱", dog: "🐶", construction: "🚧", no_entry: "⛔", question: "❓",
  exclamation: "❗", information_source: "ℹ️", 100: "💯", checkered_flag: "🏁", seedling: "🌱",
  arrow_right: "➡️", arrow_left: "⬅️", arrow_up: "⬆️", arrow_down: "⬇️", recycle: "♻️", robot: "🤖",
  green_circle: "🟢", yellow_circle: "🟡", red_circle: "🔴", iphone: "📱", computer: "💻",
};

export const withEmoji = (text) =>
  text.replace(/(?<![\w:/])(:([a-z0-9_+-]+):)(?![\w:/])/g, (_all, whole, name) =>
    Object.hasOwn(names, name) ? names[name] : whole,
  );

const parts =
  /(?<kept>^[ \t>]*(?<mark>`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:^[ \t>]*\k<mark>[`~]*[ \t]*$|(?![\s\S]))|(?![\s\S]))|(?<tick>`+)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\k<tick>(?!`)|`+|\\[\s\S]|\]\([^)\n]*\)|https?:\/\/[^\s<>]+)|!\[(?<empty>\])?|(?<br><br\s*\/?>)|:[a-z0-9_+-]+:/gim;

/**
 * Markdown for Herdr's own viewer, with what it leaves out written another
 * way. A picture becomes a link, since it could be anywhere. Code, addresses
 * and escaped characters stay as they are.
 */
export const forViewer = (text) =>
  text.replace(parts, (all, ...rest) => {
    const { kept, empty, br } = rest.at(-1);
    const [at, whole] = rest.slice(-3);
    if (kept !== undefined) return all;
    if (all.startsWith("!")) return empty ? "[Image]" : "[Image: ";
    if (br) {
      // A new line would end a table's row.
      const start = whole.lastIndexOf("\n", at) + 1;
      const line = whole.slice(start).split("\n", 1)[0];
      return line.includes("|") ? " " : "  \n";
    }
    const around = (whole[at - 1] ?? "") + all + (whole[at + all.length] ?? "");
    const changed = withEmoji(around);
    return changed === around ? all : withEmoji(all);
  });
