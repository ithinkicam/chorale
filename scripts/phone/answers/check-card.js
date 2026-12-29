import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

// Exercises the phone's request card against a mock API. No agent is involved.
const browser = await chromium.launch({ channel: "chrome" });
try {
  await mkdir("artifacts", { recursive: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(8000);
  const url = process.env.PHONE_URL || new URL("../../../artifacts/phone/index.html", import.meta.url).href;
  const ask = (letter, command) => ({
    id: letter.repeat(32),
    heading: "Approve Bash <b>",
    text: "Bash command\nCheck the pantry\n\n" + command,
    cut: false,
    choices: ["Yes", "Yes, and don’t ask again for: pantry *", "No"],
  });
  const snapshot = {
    name: "Wren", key: "k", draftKey: "d", status: "blocked", canSend: false, transcript: true,
    turns: [{ by: "Wren", text: "Checking the pantry." }],
    request: ask("a", "pantry list --all"),
  };
  const sent = [];
  let reply = { json: { ok: true, outcome: "moved" } };
  let onAnswer = () => {};
  await page.route("**/api/agents/t2", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: snapshot });
    sent.push(route.request().postDataJSON());
    onAnswer();
    return route.fulfill(reply);
  });
  await page.goto(url + "?view=live&agent=t2");
  const card = page.locator(".request");
  const yes = card.getByRole("button", { name: "Yes", exact: true });
  await card.waitFor();
  assert.equal(await card.locator("h2").innerText(), "Approve Bash <b>");
  assert.match(await card.innerText(), /pantry list --all/);
  assert.equal(await page.locator(".attention").count(), 0);
  assert.deepEqual(await card.locator(".lasting").allInnerTexts(), [
    "Yes, and don’t ask again for: pantry *\nLasts beyond this request",
  ]);
  const labels = {
    "Yes, proceed (y)": false,
    "Yes, run command": false,
    "No, and tell Codex what to do differently (esc)": false,
    "No, cancel": false,
    "Yes, and switch to auto mode": true,
    "Yes, and always allow for commands that start with 'ls'": true,
    "Yes, allow all edits during this session (shift+tab)": true,
    "Yes, I trust this folder": true,
  };
  for (const [label, expected] of Object.entries(labels))
    assert.equal(await page.evaluate((text) => lasting(text), label), expected, label);

  // The same request is left alone, and a new one can't be hit by an early tap.
  await card.evaluate((el) => (el.dataset.kept = "yes"));
  const polled = () => page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith("/t2"));
  await polled();
  await page.waitForTimeout(100);
  assert.equal(await card.getAttribute("data-kept"), "yes");
  assert.ok(await yes.isEnabled());
  snapshot.request = ask("b", "pantry clear --all");
  await page.evaluate(() => {
    window.early = null;
    new MutationObserver(() => {
      const button = document.querySelector(".request button");
      if (window.early === null && /clear/.test(document.querySelector(".request")?.textContent)) {
        window.early = button.disabled;
        button.click();
      }
    }).observe(document.querySelector("#request"), { childList: true });
  });
  await card.getByText("pantry clear --all").waitFor();
  assert.equal(await page.evaluate(() => window.early), true);
  assert.equal(sent.length, 0);

  // Large text on a narrow phone still reaches every choice.
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => (document.documentElement.style.fontSize = "30px"));
  assert.ok(await card.evaluate((el) => el.scrollWidth <= el.clientWidth));
  const no = card.getByRole("button", { name: "No", exact: true });
  await no.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "artifacts/phone-approval-large.png" });
  assert.ok(await no.evaluate((el) => {
    const b = el.getBoundingClientRect();
    return b.bottom <= innerHeight && document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === el;
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => (document.documentElement.style.fontSize = "20px"));
  await page.waitForTimeout(1100);
  await page.screenshot({ path: "artifacts/phone-approval.png" });

  onAnswer = () => Object.assign(snapshot, { status: "working", request: undefined });
  await no.tap();
  await page.getByText("Answered “No”. Wren has moved on.").waitFor();
  await card.waitFor({ state: "detached" });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].answer, { request: "b".repeat(32), choice: 2 });

  const again = async (letter, next, notice, after = () => {}) => {
    reply = next;
    onAnswer = after;
    Object.assign(snapshot, { status: "blocked", request: ask(letter, "pantry " + letter) });
    await card.getByText("pantry " + letter, { exact: false }).waitFor();
    const before = sent.length;
    await yes.tap();
    await page.getByText(notice).waitFor();
    assert.equal(sent.length, before + 1);
  };
  // Two quick taps are one answer.
  Object.assign(snapshot, { status: "blocked", request: ask("9", "pantry double") });
  reply = { json: { ok: true, outcome: "waiting" } };
  onAnswer = () => {};
  await card.getByText("pantry double").waitFor();
  await yes.and(page.locator(":enabled")).waitFor();
  const taps = sent.length;
  await yes.evaluate((button) => (button.click(), button.click()));
  await page.getByText(/still waiting. Check Terminal/).waitFor();
  assert.equal(sent.length, taps + 1);

  await again("c", { json: { ok: true, outcome: "waiting" } }, /still waiting. Check Terminal/);
  assert.equal(await card.count(), 1);
  await again("d", { status: 409 }, "Nothing was pressed. The request changed, or another answer was on its way.");
  await again("e", { status: 503 }, /Can’t confirm the answer/);
  // The reply was lost. If the press did arrive, the server says so and the buttons go.
  Object.assign(snapshot.request, { choices: [], answered: true });
  await card.getByText("Already answered. If it’s still here, check Terminal.").waitFor();
  assert.equal(await card.getByRole("button").count(), 0);
  await again("8", { json: { ok: true, outcome: "spent" } }, /already has an answer, so nothing more was pressed/);
  await again("f", { json: { ok: true, outcome: "next" } }, /has another request/, () => (snapshot.request = ask("0", "pantry zero")));
  await card.getByText("pantry zero").waitFor();

  snapshot.request = { ...ask("1", "Which shelf?"), choices: [], cut: true };
  await card.getByText("Answer this one in Terminal.").waitFor();
  assert.equal(await card.getByRole("button").count(), 0);
  delete snapshot.request;
  await page.locator(".attention summary").waitFor();
  assert.equal(await card.count(), 0);
  console.log("Request card, changed requests, large text and every outcome passed");
} finally {
  await browser.close();
}
