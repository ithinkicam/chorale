import "./kit.js";
import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser=await chromium.launch({channel:"chrome"});
try {
  const page=await browser.newPage({reducedMotion:"reduce",viewport:{width:820,height:800}});
  await page.goto(new URL("../../artifacts/kit.html",import.meta.url).href);
  const state=()=>page.locator("#mini").evaluate(el=>el.toDataURL());
  const expressions=new Set();
  assert.equal(await page.locator("#pause").innerText(),"Play");
  await page.screenshot({path:"artifacts/kit.png"});
  await page.setViewportSize({width:320,height:740});
  for(const button of await page.locator("nav button").all()){
    await button.click();
    expressions.add(await state());
    assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
  }
  assert.equal(expressions.size,4);
  await page.locator("#again").click();
  await page.waitForFunction(old=>document.querySelector("#mini").toDataURL()!==old,await state(),{timeout:3000});
  await page.locator("#pause").click();
  assert.equal(await page.locator("#pause").innerText(),"Play");
} finally {await browser.close()}
