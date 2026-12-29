import "./build.js";
import {chromium} from "playwright";
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {checkStory} from "./story-check.js";
import {checkNotice} from "./notice-check.js";
const browser=await chromium.launch({channel:"chrome"});
try{
  const p=await browser.newPage({reducedMotion:"reduce"});
  p.setDefaultTimeout(4000);
  const errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  await p.goto(new URL("../../artifacts/socks.html",import.meta.url).href);
  const picture=()=>p.locator("#actor").evaluate(c=>c.toDataURL());
  assert.match(await p.innerText("#play"),/Play/);
  for(const width of [1152,768,390,320]){
    await p.setViewportSize({width,height:900});
    await p.waitForFunction(small=>document.querySelector(".timeline").parentElement.matches(".work")===small,width<=720);
    await p.focus("#pose");
    await p.keyboard.press("Tab");
    assert.equal(await p.evaluate(()=>document.activeElement.id),width<=720?"play":"singer");
    await p.evaluate(()=>document.activeElement.blur());
    await p.screenshot({path:"artifacts/workshop-"+width+".png",fullPage:true});
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),String(width));
  }
  await p.setViewportSize({width:390,height:844});
  await p.selectOption("#singer","Kit");
  for(let i=1;i<=4;i++){
    await p.selectOption("#pose",{index:i});
    await p.selectOption("#prop","robe");
    await p.locator(".stage").screenshot({path:"artifacts/kit-"+i+".png"});
    const poses=new Set();
    for(const tile of await p.locator("#frames button:not([hidden])").all()){
      await tile.click();
      poses.add(await picture());
    }
    assert.ok(poses.size>=4,"pose "+i);
    const robe=await picture();
    assert.equal(await p.locator('#prop option[value="mug"]').isDisabled(),i===4);
    for(const prop of i===4?["pillow","none"]:["pillow","mug","none"]){
      await p.selectOption("#prop",prop);
      assert.ok(await picture()!==robe,prop+" "+i);
    }
  }
  const singers=await p.evaluate(()=>players.map(({name,recline})=>({name,recline})));
  for(const {name,recline} of singers)for(const [support,story] of Object.entries(recline)){
    checkStory(story,name+" "+support);
  }
  // The far hand is hidden by the book. The near hand covers it.
  const grips=await p.evaluate(()=>players.map(person=>{
    const c=document.createElement("canvas");c.width=96;c.height=80;
    const s={...settings(),person,pose:4,prop:"none",book:true,body:true,rig:false,ghost:false};
    draw(c,0,s);
    const [far,near]=reading(s)[0].arms.map(arm=>arm[2]);
    const at=([x,y])=>"#"+[...c.getContext("2d").getImageData(x,y+16,1,1).data].slice(0,3)
      .map(v=>v.toString(16).padStart(2,"0")).join("");
    return {skin:person.skin.toLowerCase(),near:at(near),far:at([far[0],far[1]-2])};
  }));
  for(const {skin,near,far} of grips){assert.equal(near,skin);assert.notEqual(far,skin);}
  assert.equal(await p.locator("#frames button:not([hidden])").count(),12);
  assert.equal(await p.getAttribute("#seek","max"),"12");
  await p.locator("#frames button").nth(11).click();
  await p.click("#next");
  assert.equal(await p.innerText("#count"),"1 / 12");
  await p.click("#back");
  assert.equal(await p.innerText("#count"),"12 / 12");
  // Losing the book leaves eight frames. Never strand the reader on a missing one.
  await p.uncheck("#book");
  assert.match(await p.innerText("#count"),/^[1-8] \/ 8$/);
  await p.check("#book");
  const strip=await p.evaluate(()=>{
    const z=3,rows=players.flatMap(person=>["none","robe"].map(prop=>({person,prop})));
    const o=document.createElement("canvas"),g=o.getContext("2d");
    o.width=12*96*z;o.height=rows.length*80*z;
    g.imageSmoothingEnabled=false;g.fillStyle="#1c1830";g.fillRect(0,0,o.width,o.height);
    rows.forEach((row,y)=>{for(let f=0;f<12;f++){
      const c=document.createElement("canvas");c.width=96;c.height=80;
      draw(c,f,{...settings(),...row,pose:4});
      g.fillStyle="#0e0c1f";g.fillRect(f*96*z,(y*80+60)*z,95*z,20*z);
      g.drawImage(c,f*96*z,y*80*z,96*z,80*z);
    }});
    return o.toDataURL();
  });
  await writeFile("artifacts/reading-fall.png",Buffer.from(strip.split(",")[1],"base64"));
  for(const [size,width,height] of [["phone",390,844],["desktop",1152,900]]){
    await p.setViewportSize({width,height});
    await p.locator("#frames button").nth(7).click();
    await p.screenshot({path:"artifacts/reading-rest-"+size+".png",fullPage:true});
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),size);
  }
  await p.setViewportSize({width:390,height:844});
  const plain=await picture();
  await p.check("#rig");
  assert.ok(await picture()!==plain);
  await p.uncheck("#rig");
  assert.ok(await picture()===plain);
  for(const name of ["Kit","June","Agnes"]){
    await p.selectOption("#singer",name);
    for(const prop of ["pillow","robe","none"]){
      await p.selectOption("#prop",prop);
      assert.ok(await p.locator("#actor").evaluate(c=>
        !c.getContext("2d").getImageData(0,0,c.width,1).data.some(Boolean)),name+prop);
    }
  }
  await checkNotice(p);
  await p.click("#reset");
  await p.click("#back");
  assert.equal(await p.inputValue("#seek"),"8");
  await p.click("#next");
  assert.equal(await p.inputValue("#seek"),"1");
  const first=await picture();
  await p.locator("#frames button").nth(1).click();
  assert.ok((await picture())!==first);
  for(const id of ["ease","body","book","socks","ghost"]){
    const before=await picture();
    await p.click("#"+id);
    assert.ok((await picture())!==before,id);
  }
  await p.click("#reset");
  assert.ok((await picture())===first);
  await p.selectOption("#singer","Kit");
  assert.ok((await picture())!==first);
  await p.selectOption("#singer","Agnes");
  await p.selectOption("#dye","Mint");
  await p.locator("#speed").press("Home");
  assert.equal(await p.innerText("#rate"),"2 fps");
  await p.click("#play");
  await p.waitForFunction(()=>document.querySelector("#seek").value!=="1");
  await p.click("#play");
  await p.locator("#seek").press("End");
  assert.equal(await p.innerText("#count"),"8 / 8");
  await p.emulateMedia({reducedMotion:"no-preference"});
  await p.reload();
  await p.waitForFunction(()=>document.querySelector("#seek").value!=="1");
  await p.emulateMedia({reducedMotion:"reduce"});
  await p.waitForFunction(()=>document.querySelector("#play").textContent.includes("Play"));
  assert.deepEqual(errors,[]);
}finally{await browser.close()}
