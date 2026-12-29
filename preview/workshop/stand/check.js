import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const browser=await chromium.launch({channel:'chrome'});
try {
const page=await browser.newPage();
const errors=[];
page.on('pageerror',e=>errors.push(e.message));
await page.goto(pathToFileURL('artifacts/stand.page.html').href);
await page.evaluate(()=>document.fonts.ready);
assert.deepEqual(errors,[]);
for(const [width,height] of [[1250,840],[390,844],[320,665],[321,665]]){
 if(width===321)await page.evaluate(()=>document.documentElement.style.setProperty("--size","30px"));
 await page.setViewportSize({width,height});
 for(let i=0;i<3;i++){
  await page.locator('nav button').nth(i).click();
  await page.locator('form textarea').fill('One more verse?');
  for(const shown of [false,true]){
   if(shown)await page.click('#toggle');
   assert.equal(await page.isVisible('aside'),shown);
   assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
   await page.screenshot({path:'artifacts/'+width+'-'+i+'-'+Number(shown)+'.png'});
  }
  await page.click('#close');
  await page.click('#change');
  await page.click('form button');
  assert.equal(await page.inputValue('form textarea'),'One more verse?');
 }
}
assert.deepEqual(errors,[]);
}finally{await browser.close()}
