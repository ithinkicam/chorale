import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const url =
    process.env.PHONE_URL ||
    new URL("../artifacts/phone/index.html", import.meta.url).href;
  const sent = [];
  let fail = false,
    offline = false;
  const snapshot = {
    key: "mock",
    draftKey: "mockdraft",
    status: "idle",
    canSend: true,
    photos: true,
    turns: Array.from({ length: 22 }, (_, i) => ({
      by: "June",
      text: "Message " + i + " <b>test</b>",
    })),
  };
  snapshot.turns.push({
    by: "June",
    text: [
      "[Open Choir](https://example.test/choir?q=1&b=2) and https://example.test/wiki_(item).",
      "[no](javascript:alert(1)) ![image](https://example.test/image) [login](https://a@example.test/)",
      "`https://example.test/code`",
      "```",
      "https://example.test/fenced",
      "```",
    ].join("\n"),
  });
  await page
    .context()
    .route("https://example.test/**", (route) =>
      route.fulfill({ body: "Opened" }),
    );
  await page.route("**/api/june", (route) => {
    if (route.request().method() === "GET")
      return offline
        ? route.fulfill({ status: 503 })
        : route.fulfill({ json: snapshot });
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: fail ? 503 : 200, json: {} });
  });
  await page.goto(url + "?view=live");
  page.setDefaultTimeout(6500);
  const box = page.locator("textarea");
  await page.locator("article").last().waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((img) => img.decode()));
  });
  assert.ok(
    await page
      .locator("main")
      .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 3),
  );
  assert.equal(await page.locator("article b").count(), 0);
  await box.fill("Test only");
  const links = page.locator("article p a");
  assert.deepEqual(await links.allTextContents(), [
    "Open Choir",
    "https://example.test/wiki_(item)",
    "Image: image",
  ]);
  const opened = page.context().waitForEvent("page");
  await links.first().tap();
  const tab = await opened;
  await tab.waitForLoadState();
  assert.equal(tab.url(), "https://example.test/choir?q=1&b=2");
  await tab.close();
  assert.equal(await box.inputValue(), "Test only");
  await page.locator("#send").tap();
  await page.getByText("Sent.", { exact: true }).waitFor();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, "Test only");
  assert.equal(sent[0].draftKey, "mockdraft");
  assert.equal(await box.inputValue(), "");
  const screenshot = await page.screenshot();
  const photo = { name: "shot.png", mimeType: "image/png", buffer: screenshot };
  await page.locator("#files").setInputFiles(photo);
  await page.locator("#tray button").tap();
  assert.equal(await page.locator("#tray img").count(), 0);
  await page.locator("#files").setInputFiles(photo);
  await page.locator("#tray img").waitFor();
  assert.equal(sent.length, 1);
  await page.locator("#send").tap();
  await page.locator("#tray img").waitFor({ state: "detached" });
  assert.match(sent[1].images[0], /^data:image\/jpeg;base64,/);
  assert.equal(sent[1].text, "");
  fail = true;
  await page.locator("#files").setInputFiles(photo);
  await page.locator("#tray img").waitFor();
  await box.fill("Keep this");
  await page.locator("#send").tap();
  await page.getByText(/Send not confirmed/).waitFor();
  assert.equal(await box.inputValue(), "Keep this");
  assert.equal(await page.locator("#tray img").count(), 1);
  snapshot.status = "blocked";
  snapshot.canSend = true; // A blocked status overrides a stale send flag.
  const panel = page.locator("#attention summary");
  await panel.waitFor();
  assert.ok(await page.locator("#send").isDisabled());
  await box.press("Meta+Enter");
  assert.equal(sent.length, 3);
  await panel.tap();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => (document.documentElement.style.fontSize = "30px"));
  await page.screenshot({ path: "artifacts/phone-attention.png" });
  assert.ok(
    await page
      .locator("#attention")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  snapshot.status = "idle";
  snapshot.canSend = true;
  await panel.waitFor({ state: "hidden" });
  assert.equal(await box.inputValue(), "Keep this");
  assert.equal(await page.locator("#tray img").count(), 1);
  assert.ok(await page.locator("#send").isEnabled());
  await page.locator(".back").tap();
  await page.getByRole("heading", { name: "The choir" }).waitFor();
  assert.equal(sent.length, 3);
  await page.goto(url + "?view=live");
  await page.locator("article").last().waitFor();
  assert.equal(await box.inputValue(), "Keep this");
  await box.fill("Survives reload");
  await page.reload();
  await page.locator("article").last().waitFor();
  assert.equal(await box.inputValue(), "Survives reload");
  snapshot.key = "restarted";
  await page.waitForResponse("**/api/june");
  await page.waitForResponse("**/api/june");
  assert.equal(await box.inputValue(), "Survives reload");
  assert.equal(await page.getByText(/session changed/).count(), 0);
  snapshot.draftKey = "another";
  await page.getByText(/session changed/).waitFor();
  assert.equal(await box.inputValue(), "");
  await page.reload();
  await page.locator("article").last().waitFor();
  assert.equal(await box.inputValue(), "");
  snapshot.draftKey = "mockdraft";
  await page.reload();
  await page.locator("article").last().waitFor();
  assert.equal(await box.inputValue(), "Survives reload");
  fail = false;
  await page.locator("#send").tap();
  await page.getByText("Sent.", { exact: true }).waitFor();
  await page.reload();
  await page.locator("article").last().waitFor();
  assert.equal(await box.inputValue(), "");
  offline = true;
  await page.reload();
  await page.getByText(/Can’t reach June/).waitFor();
  await box.fill("Written offline");
  await page.reload();
  await page.getByText(/Can’t reach June/).waitFor();
  assert.equal(await box.inputValue(), "Written offline");
  offline = false;
  await page.locator("article").last().waitFor();
  assert.equal(await box.inputValue(), "Written offline");
  assert.equal(await page.getByText(/session changed/).count(), 0);
  const { turns } = snapshot;
  Object.assign(snapshot, { running: false, draftKey: null, canSend: false, turns: [] });
  await page.getByText("June isn’t running right now.").waitFor();
  assert.equal(await box.inputValue(), "Written offline");
  assert.ok(await page.locator("#send").isDisabled());
  delete snapshot.running;
  Object.assign(snapshot, { draftKey: "mockdraft", canSend: true, turns });
  await page.locator("article").last().waitFor();
  assert.equal(await box.inputValue(), "Written offline");

  const agents = [
    { address: "t1", name: "June", app: "codex", status: "idle", where: "~ / 1", remote: false, pinned: true },
    { address: "t2", name: "Claude Code", app: "claude-code", status: "idle", where: "~ / 2", remote: false },
    { address: "t3", name: "Builder <i>x</i>", app: "codex", status: "done", where: "~ / 3", remote: false },
    { address: "t4", name: "OpenCode", app: "opencode", status: "idle", where: "~ / 4", remote: false },
    { address: "t6", name: "Alto", app: "antigravity", status: "idle", where: "~ / 6", remote: false },
    { address: "mini/t5", name: "Claude Code", app: "claude-code", status: "idle", where: "", remote: true },
  ];
  const agentSnaps = {
    t2: { draftKey: "claudekey", transcript: true, canSend: true, turns: [{ by: "Claude Code", text: "Claude reply" }] },
    t3: { draftKey: "builderkey", transcript: true, canSend: true, turns: [{ by: "Builder <i>x</i>", text: "Builder reply" }] },
    t4: { draftKey: null, transcript: false, canSend: false, turns: [] },
    t6: { draftKey: "altokey", transcript: true, readOnly: true, canSend: true, turns: [{ by: "Alto", text: "Alto reply" }] },
    "mini/t5": { draftKey: null, transcript: false, terminalOnly: true, canSend: false, turns: [] },
  };
  const identity = { t2: "claudekey", t3: "builderkey" };
  const agentSent = [];
  await page.route("**/api/agents**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const rest = path.slice(path.indexOf("/api/agents") + 11);
    if (!rest) return route.fulfill({ json: { agents } });
    const address = decodeURIComponent(rest.slice(1));
    const agent = agents.find((a) => a.address === address);
    if (!agent) return route.fulfill({ status: 404 });
    if (route.request().method() === "GET")
      return route.fulfill({
        json: { ...agentSnaps[address], ...agent, key: "agentkey", photos: true, status: agent.status },
      });
    const body = route.request().postDataJSON();
    agentSent.push({ address, ...body });
    if (body.draftKey !== identity[address]) return route.fulfill({ status: 409 });
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto(url + "?view=agents");
  // Some agents can be read here and not written to, even if a send flag says otherwise.
  await page.goto(url + "?view=live&agent=t6");
  await page.getByText("Alto reply").waitFor();
  await page.getByText("You can read Alto here, but not send. Use Terminal to reply.").waitFor();
  for (const hidden of [box, page.locator("#send"), page.locator("#photo"), page.locator("#anyway")])
    assert.equal(await hidden.isVisible(), false);
  agentSnaps.t6.turns = [];
  await page.getByText("No messages to show from Alto here. Use Terminal to check. You can read").waitFor();
  Object.assign(agentSnaps.t6, { readOnly: false });
  await page.getByText("No messages to show from Alto here. Use Terminal to check.", { exact: true }).waitFor();
  assert.ok(await box.isVisible());
  // A new session in the same terminal has no transcript at first.
  await page.goto(url + "?view=live&agent=t2");
  await page.getByText("Claude reply").waitFor();
  await box.fill("For the first session");
  await page.locator("#files").setInputFiles(photo);
  await page.locator("#tray img").waitFor();
  const { turns: firstTurns } = agentSnaps.t2;
  Object.assign(agentSnaps.t2, { draftKey: null, transcript: false, canSend: false, turns: [] });
  await page.getByText(/Can’t find .+ conversation/).waitFor();
  Object.assign(agentSnaps.t2, { draftKey: "secondkey", transcript: true, canSend: true, turns: [{ by: "Claude Code", text: "Second session" }] });
  await page.getByText("Second session").waitFor();
  assert.equal(await box.inputValue(), "");
  assert.equal(await page.locator("#tray img").count(), 0);
  await page.getByText(/session changed/).waitFor();
  Object.assign(agentSnaps.t2, { draftKey: "claudekey", turns: firstTurns });
  await page.getByText("Claude reply").waitFor();
  assert.equal(await box.inputValue(), "For the first session");
  await box.fill("");
  await page.goto(url + "?view=agents");
  const entries = page.locator(".agents a");
  await entries.first().waitFor();
  assert.equal(await entries.count(), 5);
  assert.equal(await page.locator(".agents i").count(), 0);
  await page.locator(".agents .remote").getByText(/Terminal only/).waitFor();
  await entries.first().tap();
  await page.locator("article").last().waitFor();
  assert.match(page.url(), /\?view=live$/);
  assert.equal(await box.inputValue(), "Written offline");
  await box.fill("Shared with June");
  await page.goto(url + "?view=live");
  await page.locator("article").last().waitFor();
  assert.equal(await box.inputValue(), "Shared with June");
  await page.goto(url + "?view=agents");
  await entries.first().waitFor();
  await page.locator('.agents a[href*="agent=t3"]').tap();
  await page.getByText("Builder reply").waitFor();
  assert.match(page.url(), /view=live&agent=t3$/);
  assert.equal(await page.locator("article i").count(), 0);
  await page.locator("h1").getByText("Builder <i>x</i>").waitFor();
  await box.fill("For the builder");
  await page.locator(".back").tap();
  await page.locator('.agents a[href*="agent=t2"]').tap();
  await page.getByText("Claude reply").waitFor();
  assert.equal(await box.inputValue(), "");
  await box.fill("For Claude");
  await page.locator(".back").tap();
  await page.locator('.agents a[href*="agent=t3"]').tap();
  await page.getByText("Builder reply").waitFor();
  assert.equal(await box.inputValue(), "For the builder");
  await page.reload();
  await page.getByText("Builder reply").waitFor();
  assert.equal(await box.inputValue(), "For the builder");
  await page.goto(url + "?view=live&agent=t2");
  await page.getByText("Claude reply").waitFor();
  assert.equal(await box.inputValue(), "For Claude");
  await page.goto(url + "?view=live");
  await page.locator("article").last().waitFor();
  assert.equal(await box.inputValue(), "Shared with June");

  await page.goto(url + "?view=live&agent=t2");
  await page.getByText("Claude reply").waitFor();
  identity.t2 = "claudekey2";
  await page.locator("#send").tap();
  await page
    .getByText("This chat changed. Your draft is kept. Reload if this keeps happening.")
    .waitFor();
  assert.equal(agentSent.at(-1).draftKey, "claudekey");
  assert.equal(agentSent.at(-1).text, "For Claude");
  assert.equal(await box.inputValue(), "For Claude");
  agentSnaps.t2.draftKey = "claudekey2";
  await page.getByText(/session changed/).waitFor();
  assert.equal(await box.inputValue(), "");
  await box.fill("New session note");
  await page.locator("#send").tap();
  await page.getByText("Sent.", { exact: true }).waitFor();
  assert.equal(agentSent.at(-1).draftKey, "claudekey2");
  assert.equal(agentSent.filter((s) => s.address === "t2").length, 2);

  await page.goto(url + "?view=live&agent=" + encodeURIComponent("mini/t5"));
  await page.getByText(/Terminal only/).waitFor();
  assert.equal(await box.isVisible(), false);
  assert.equal(await page.locator("#send").isVisible(), false);
  await page.goto(url + "?view=live&agent=t4");
  await page.getByText(/Can’t find .+ conversation/).waitFor();
  assert.equal(await box.isVisible(), false);
  await page.goto(url + "?view=live&agent=t9");
  await page.getByText(/no longer running/).waitFor();
  assert.equal(agentSent.filter((s) => s.address !== "t2").length, 0);
  console.log("Mocked live send, failure, escaping and draft isolation passed");
  console.log(
    "Agent list, per-agent drafts, changed identity, Terminal-only and direct links passed",
  );
  console.log(
    "Saved drafts survived reload, restart and an unreachable Mac, and cleared on send",
  );
} finally {
  await browser.close();
}
