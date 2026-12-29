import { createInterface } from "node:readline";
import { openSeat, rehearsalFolder } from "./bridge.js";
import { lyraHistory } from "../history.js";
import { localReply } from "../run.js";
import { cleanText, help, rehearsal } from "./seat.js";

process.umask(0o077);
const book = lyraHistory(rehearsalFolder);
const ask = rehearsal(book, localReply);
const input = createInterface({ input: process.stdin, output: process.stdout, historySize: 0 });
console.log("Lyra · Mac rehearsal · shared with the phone rehearsal · separate from private chat\nHerdr can retain scrollback.\n" + help);
input.setPrompt("♪ ");
function report(state) {
  if (process.env.HC_TERMINAL_ID && process.stdout.isTTY)
    process.stdout.write(`\x1b]7501;state=${state}:app=lyra\x1b\\`);
}
const seat = await openSeat(rehearsalFolder, async (line, phone) => {
  if (phone) console.log("\nPhone · " + cleanText(line));
  const talking = !line.trim().startsWith("/");
  if (talking) {
    report("working");
    console.log("Thinking…");
  }
  try {
    const words = await ask(line);
    console.log(words);
    return words;
  } finally {
    if (talking) report("idle");
    if (phone && !input.closed) input.prompt(true);
  }
});
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  if (!input.closed) input.close();
  await seat.close();
}
process.once("SIGINT", () => { void stop().finally(() => process.exit(0)); });
process.once("SIGTERM", () => { void stop().finally(() => process.exit(0)); });
report("idle");
input.prompt();
try {
  for await (const line of input) {
    if (line.trim() === "/bye") break;
    try {
      if (line.trim()) await seat.type(line);
    } catch (error) {
      console.log(error === 409 ? "Still answering. Try again." : "Couldn’t finish. Check the local model and notebook.");
    }
    if (!input.closed) input.prompt();
  }
} finally {
  await stop();
}
