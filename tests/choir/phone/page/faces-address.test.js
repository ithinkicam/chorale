import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resting } from "../../../../mobile/attention/ledge.js";
import { facesApi } from "../../../../scripts/phone-api.js";
import { roomNotes } from "../../../../scripts/phone/room.js";
import { singer } from "../../../../scripts/phone/seats.js";
import { faceId, faceSvg } from "../../../../shared/choir/faces.js";
import { expressions } from "../../../../shared/choir/portraits.js";
import { apps as roomApps, writeNote } from "../../../../shared/choir/room/store.js";
import { COLOURS } from "../../../../shared/liturgical.js";
import { temporary } from "../../../tidy/temporary.js";

// The page is one script, so its rule for a face address is read out of its source.
const rule = /^const faceURL = [\s\S]*?;$/m.exec(readFileSync(new URL("../../../../mobile/phone.js", import.meta.url), "utf8"));
const accepted = new Function(rule[0] + "\nreturn faceURL;")();
const face = { skin: 5, hair: 5, style: 3, glasses: true, beard: true, moustache: true };
const apps = ["codex", "claude-code", "claude", "agy", "antigravity", "opencode"];
const owner = { host: "test.example", login: "owner" };

/** The page takes the address, and the server draws what it asks for. */
function shows(address) {
  assert.equal(accepted(address), address);
  let status, body;
  const res = { writeHead: (code) => ((status = code), res), end: (sent) => (body = sent) };
  facesApi(owner)({ method: "GET", url: "/" + address, headers: { host: owner.host, "tailscale-user-login": owner.login } }, res);
  assert.equal(status, 200, address);
  assert.match(body, /^<svg/);
}

test("Every seated singer's face address is one the page takes and the server draws", () => {
  for (const app of apps)
    for (const status of ["working", "blocked", "done", "idle", undefined]) {
      const seated = singer({ seats: { t1: { name: "Wren", face, app } } }, { address: "t1", app, status });
      shows(seated.face);
      assert.ok(resting(seated.face), seated.face);
    }
});

test("Every season's robe makes a face address the page takes", () => {
  for (const colour of Object.values(COLOURS)) {
    const address = `api/faces/${faceId(face, "claude", "done", colour)}.svg`;
    assert.equal(accepted(address), address);
    assert.ok(faceSvg(address.slice(10, -4)), colour);
    assert.ok(resting(address), colour);
  }
});

test("Every face in the Green Room is one the page takes and the server draws", async () => {
  const folder = temporary("faces");
  const at = Date.UTC(2030, 0, 2);
  for (const [i, expression] of [undefined, ...expressions].entries())
    await writeNote(folder, {
      v: 1,
      id: `${at + i}-${String(i).padStart(12, "0")}`,
      at: at + i,
      text: "note " + i,
      to: null,
      project: null,
      links: [],
      ...(expression && { expression }),
      author: { name: "Rowan", face, app: Object.keys(roomApps)[i % Object.keys(roomApps).length], session: "00000000-0000-4000-8000-000000000001", verified: true },
    });
  const { notes } = await roomNotes(folder, { pubPath: temporary("keys") + "/none.pub" })();
  assert.equal(notes.length, expressions.length + 1);
  for (const note of notes) shows(note.author.face);
});
