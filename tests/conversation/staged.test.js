import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseAgyConversation } from "../../shared/antigravity.js";
import { parseCodex } from "../../shared/choir/codex.js";
import { readNotes } from "../../shared/choir/notes.js";
import { readStop } from "../../shared/choir/stops.js";
import { parseConversation } from "../../shared/conversation/conversation.js";
import { parseOpenCode } from "../../shared/conversation/programs/opencode.js";
import { conversationEvents } from "../../shared/conversation/events.js";
import { cases, zone } from "./staged/cases.js";
import { compare, readCase } from "./staged/compare.js";
import { eventFiles, stageEvents } from "./staged/files.js";

const shared = fileURLToPath(new URL("../../shared/", import.meta.url));
const readers = { "claude-code": parseConversation, codex: parseCodex, antigravity: parseAgyConversation, opencode: parseOpenCode };
const options = { readNotes, readStop: (text, at) => readStop(text, at, zone) };

test("A staged copy of the event layer runs on its own and gives the same events", async () => {
  const folder = mkdtempSync(join(tmpdir(), "chorale-layer-"));
  try {
    const files = stageEvents(folder);
    assert.ok(files.every((file) => existsSync(join(folder, file))));
    const staged = await import(pathToFileURL(join(folder, "conversation/events.js")));
    for (const it of cases)
      assert.deepEqual(readCase(it, staged.conversationEvents, zone), readCase(it, conversationEvents, zone), it.name);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("The event layer imports only its own files, and any other way of loading is refused", () => {
  const files = eventFiles();
  for (const file of ["conversation/ledger.js", "conversation/conversation.js", "choir/codex.js", "antigravity.js"])
    assert.ok(files.includes(file), file);
  // The Mac chat's screen code imports Herdr, so the same rule must refuse it.
  assert.throws(() => eventFiles("../native/composer/messages.js"), /reaches outside shared/);
  const folder = mkdtempSync(join(tmpdir(), "chorale-imports-"));
  try {
    const odd = [
      'const a = 1; import "node:fs";', 'import/**/"node:fs";', 'import x from /* y */ "node:fs";', 'import /* y */ ("node:fs");',
      'import "node:fs";', 'require("fs");', 'fetch("http://example.test");', 'export * from "node:fs";', 'import {\n  open,\n} from "node:fs";',
    ];
    for (const source of odd) {
      writeFileSync(join(folder, "odd.js"), source + "\n");
      assert.throws(() => eventFiles(relative(shared, join(folder, "odd.js"))), /can't follow|reaches outside/, source);
    }
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("Events match the chat's readers, apart from failed tools and Codex interruptions", () => {
  for (const it of cases)
    compare(it, readCase(it, conversationEvents, zone), readers[it.harness](it.text, options).items);
});
