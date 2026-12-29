import "./build.js";
import {chromium} from "playwright";
import assert from "node:assert/strict";

// PCM silence to exercise the real decoder without a recording.
const data=Buffer.alloc(32044);
data.write("RIFF");data.writeUInt32LE(data.length-8,4);data.write("WAVEfmt ",8);
data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
data.writeUInt32LE(8000,24);data.writeUInt32LE(16000,28);data.writeUInt16LE(2,32);
data.writeUInt16LE(16,34);data.write("data",36);data.writeUInt32LE(32000,40);
const browser=await chromium.launch({channel:"chrome",args:["--mute-audio"]});
try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(4000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  const asked=[];
  page.on("request",r=>r.url().startsWith("blob:")||asked.push(r.url()));
  await page.goto(process.argv[2]??new URL("../../artifacts/samples.html",import.meta.url).href);
  const ui=process.argv[2]?page.frameLocator("iframe"):page;
  const [a,b]=[0,1].map(i=>ui.locator("section").nth(i));
  const file=a.locator("input[type=file]");
  await file.setInputFiles({name:"silent.wav",mimeType:"audio/wav",buffer:data});
  await a.locator(".copy").click();
  await b.locator(".start").press("ArrowRight");
  await a.locator(".loop").click();
  await ui.locator("#save").click();
  await ui.locator("#both").click();
  await ui.getByText("■ Stop",{exact:true}).nth(1).waitFor();
  await ui.locator("#stop").click();
  assert.equal(await ui.getByText("▶ Play",{exact:true}).count(),2);
  const cue=ui.locator("#call"),quiet=await cue.textContent();
  await cue.click();
  await ui.locator("#answer").click();
  await ui.getByText("■ Stop",{exact:true}).nth(1).waitFor();
  assert.notEqual(await cue.textContent(),quiet,"the cue says it is playing");
  assert.match(await a.locator(".loop").textContent(),/on/);
  assert.match(await b.locator(".loop").textContent(),/off/);
  await page.keyboard.press("Escape");
  assert.equal(await cue.textContent(),quiet);
  assert.equal(await ui.getByText("▶ Play",{exact:true}).count(),2);
  await b.locator(".start").press("Home");
  await ui.getByText("Take 1",{exact:true}).click();
  assert.equal(await b.locator(".start").inputValue(),"0.001");
  // Two settings were kept, and going back to one of them again adds no more.
  const kept=ui.locator("#history button");
  assert.equal(await kept.count(),2);
  for(let i=0;i<3;i++)await ui.getByText("Take 1",{exact:true}).click();
  assert.equal(await kept.count(),2);
  await ui.getByText(/^Take 1 is back/).waitFor();
  await ui.getByText(/^Leaving this page, even for an alert, clears/).waitFor();
  // Her largest text: the bar that stays at the top must leave room for the rest.
  await page.setViewportSize({width:320,height:640});
  // A short slider jumps too far for each touch, so each has the clip's full width.
  const [slider,wave]=await Promise.all([".start","canvas"].map(async s=>(await a.locator(s).boundingBox()).width));
  assert.ok(slider>=wave-1,"the slider is "+slider+" wide and the picture "+wave);
  const bar=await ui.locator("header").evaluate(el=>{
    const root=el.ownerDocument.documentElement;
    root.style.setProperty("--size","30px");
    const tall=el.getBoundingClientRect().height;
    root.style.removeProperty("--size");
    return tall;
  });
  assert.ok(bar<=640/3,"the bar takes "+bar+" of 640");
  for(const width of [320,390,1100]){
    await page.setViewportSize({width,height:844});
    assert.ok(await ui.locator("main").evaluate(el=>el.scrollWidth<=el.clientWidth),String(width));
    await ui.locator("main").evaluate(el=>el.ownerDocument.defaultView.scrollTo(0,0));
    await page.screenshot({path:"artifacts/sampler-"+width+".png",fullPage:true});
  }
  await file.setInputFiles({name:"bad.wav",mimeType:"audio/wav",buffer:Buffer.from("bad")});
  await a.getByText(/Couldn’t open/).waitFor();
  await page.setViewportSize({width:390,height:844});
  await ui.locator("main").evaluate(el=>el.ownerDocument.defaultView.scrollTo(0,0));
  const words=await a.getByText(/Couldn’t open/).boundingBox();
  assert.ok(words.y+words.height<=844,"the reason is on the screen, beside the clip");
  await file.setInputFiles({name:"silent.wav",mimeType:"audio/wav",buffer:data});
  await a.getByText(/Couldn’t open/).waitFor({state:"detached"});
  // A phone that wakes its sound late, or never.
  await ui.locator("main").evaluate(el=>{const w=el.ownerDocument.defaultView;w.AudioContext.prototype.resume=()=>new Promise(done=>w.wake=done);Object.defineProperty(el.ownerDocument.defaultView.AudioContext.prototype,"state",{configurable:true,get:()=>w.awake?"running":"suspended"})});
  await a.locator(".play").click();
  const late=ui.getByText(/hasn’t started/);
  await a.getByText(/hasn’t started/).waitFor();
  await ui.locator("#stop").click();
  assert.equal(await late.count(),0,"stopping takes the words away");
  await b.locator(".play").click();
  await a.locator(".copy").click();
  await a.locator(".play").click();
  await late.waitFor();
  assert.equal(await b.getByText(/hasn’t started/).count(),0,"a play that was called off says nothing");
  await ui.locator("main").evaluate(el=>{const w=el.ownerDocument.defaultView;w.awake=true;w.wake()});
  await a.getByText("■ Stop",{exact:true}).waitFor();
  assert.equal(await late.count(),0,"waking late takes the words away");
  await file.setInputFiles({name:"bad.wav",mimeType:"audio/wav",buffer:Buffer.from("bad")});
  await a.getByText(/Couldn’t open/).waitFor();
  await ui.locator("#stop").click();
  assert.equal(await a.getByText(/Couldn’t open/).count(),1,"stopping keeps the reason a file was refused");
  assert.equal(await a.locator(".filename").textContent(),"silent.wav");
  assert.deepEqual(errors,[]);
  assert.ok(asked.length&&asked.every(url=>/\/(samples(\.html|\/page)?)$/.test(url)),"only the page itself was asked for: "+asked);
  assert.equal(await ui.locator("main").evaluate(()=>{try{return localStorage.length}catch{return 0}}),0);
}finally{await browser.close()}
