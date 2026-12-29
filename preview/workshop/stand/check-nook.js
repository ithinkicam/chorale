import {chromium} from 'playwright';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'chrome'});
try{
 for(const width of [320,390,1220]){
  const page=await browser.newPage({viewport:{width,height:width===320?640:800}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL('artifacts/phone/previews/nook.page.html').href);
  await page.evaluate(async size=>{
   await document.fonts.ready;
   document.documentElement.style.setProperty('--size',size+'px');
   document.querySelector('article').scrollTop=1e6;
  },width===320?30:20);
  await page.screenshot({path:'artifacts/nook'+width+'.png'});
  await page.fill('textarea','A draft');
  await page.locator('.line p').last().evaluate(p=>{
   const range=document.createRange(), start=p.textContent.indexOf('one foot');
   range.setStart(p.firstChild,start);range.setEnd(p.firstChild,start+8);
   const s=getSelection();s.removeAllRanges();s.addRange(range);
  });
  await page.locator('#keep').waitFor({timeout:2500});
  assert.ok(await page.getByRole('button',{name:'Bookmark',exact:true}).isVisible());
  assert.equal(await page.textContent('#keep'),'');
  assert.ok((await page.locator('#keep').boundingBox()).width>=44);
  assert.ok(await page.isVisible('#toggle'));
  await page.screenshot({path:'artifacts/bookmark'+width+'.png'});
  await page.locator('#keep').click({timeout:2500});
  assert.equal(await page.textContent('blockquote'),'one foot');
  await page.click("#choices button:first-child");
  await page.click('#toggle');
  await page.screenshot({path:'artifacts/pins'+width+'.png'});
  assert.equal(await page.locator('.pin').count(),2);
  assert.equal(await page.locator('.pin button').nth(2).textContent(),'one foot');
  await page.locator('.pin button').last().click();
  await page.click('#close');
  await page.locator('.by button').first().click();
  await page.click('#choices button:nth-child(2)');
  await page.click('#cancel');
  assert.equal(await page.textContent('#count'),'1');
  await page.locator('.by button').first().click();
  await page.click('#choices button:nth-child(2)');
  await page.click('#choices button');
  await page.click('#toggle');
  assert.equal(await page.locator('.pin.shared').count(),1);
  await page.locator('.pin.shared button').first().click();
  assert.equal(await page.inputValue('textarea'),'A draft');
  if(width>850){
   await page.click('#close');
   await page.locator('.line p').first().click({button:'right'});
   assert.ok(await page.isVisible('dialog'));
   await page.click('#cancel');
  }
  assert.deepEqual(errors,[]);
  assert.ok(await page.evaluate(()=>document.body.scrollWidth===innerWidth));
  await page.close();
 }
}finally{await browser.close()}
