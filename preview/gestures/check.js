import "./build.js";
import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({channel:"chrome"});
try {
  const page=await browser.newPage({reducedMotion:"reduce"});
  await page.goto(new URL("../../artifacts/gestures.html",import.meta.url).href);
  assert.equal(await page.locator("#motion").innerText(),"Play motion");
  for(const width of [320,960]) {
    await page.setViewportSize({width,height:850});
    for(let i=0;i<5;i++){
      await page.locator("nav button").nth(i).click();
      assert.equal(await page.locator("#small svg").evaluate(s=>s.clientWidth),48);
      assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
      assert.equal(await page.locator("nav [aria-pressed=true]").count(),1);
    }
  }
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.locator("h1").innerText(),"Nose in a book");
  await page.screenshot({path:"artifacts/gestures.png"});
  await page.locator("#motion").click();
  await page.waitForFunction(old=>document.querySelector("#small").innerHTML!==old,await page.locator("#small").innerHTML(),{timeout:5000});
} finally { await browser.close(); }
