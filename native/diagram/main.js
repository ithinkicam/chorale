// Run as its own program, so a hard diagram can't hold up the chat.
// node main.js svg SOURCE [COLORS]          prints the drawing
// node main.js png SOURCE COLORS FOLDER     saves it, and prints name, width, height and words
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { draw } from "./draw.js";

const [kind, source, colors, folder] = process.argv.slice(2);
try {
  const { svg, width, height, words } = draw(source, { colors: JSON.parse(colors || "{}") });
  if (kind === "svg") process.stdout.write(svg);
  else {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    for (const old of readdirSync(folder).filter((file) => /^[-a-f0-9]{36}\.png$/.test(file)))
      if (Date.now() - statSync(join(folder, old)).mtimeMs > 86400000) unlinkSync(join(folder, old));
    const name = randomUUID();
    const from = join(folder, "." + name + ".svg");
    // Drawn at three times the size, so it stays sharp when zoomed.
    writeFileSync(from, svg, { mode: 0o600, flag: "wx" });
    try {
      // Graphics hardware can refuse a picture beyond about 16,000 on a side.
      const wide = Math.max(1, Math.floor(width * Math.min(3, 6000 / width, 8000 / height)));
      execFileSync("/usr/bin/sips", ["-s", "format", "png", "--resampleWidth", String(wide), from, "--out", join(folder, name + ".png")], { stdio: "ignore", timeout: 5000 });
    } finally {
      unlinkSync(from);
    }
    console.log([name + ".png", width, height, words].join("\n"));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
