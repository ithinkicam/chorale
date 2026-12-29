import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {writeFile} from "node:fs/promises";
import {eyes,lens,neck,story} from "../../native/noticing/notice.js";

// Fingerprints of every frame and thumbnail. After changing the art on purpose,
// look at artifacts/quiet-notice.png before replacing them.
const approved={June:"a1cf0cf18fe45df0",Kit:"2afce6180ca8056a",Agnes:"0b2fe74b635a3794"};

// The head may turn and lean. It never grows, shrinks or leaves the neck.
function checkSinger({name,skin,rows,notice},{edge,clasp}) {
  const say=(i,text)=>name+" frame "+(i+1)+": "+text;
  assert.deepEqual(notice.map(f=>f.phase),
    ["read","glance","turn","look","brow","look","return","read"],name);
  assert.deepEqual(notice.at(-1).rows,notice[0].rows,name+" should end where it began");
  const start=row=>row.findIndex(Boolean);
  const outline=row=>row.slice(start(row),row.findLastIndex(Boolean)+1).map(Boolean);
  let crown=0;
  notice.forEach((f,i)=>{
    let last=Infinity;
    f.rows.forEach((row,y)=>{
      if(y>=neck)return assert.deepEqual(row.slice(0,48),rows[y],say(i,"moved below the neck, row "+y));
      if(!rows[y].some(Boolean))return;
      assert.deepEqual(outline(row),outline(rows[y]),say(i,"outline changed on row "+y));
      const shift=start(row)-start(rows[y]);
      assert.ok(shift>=0&&shift<=last&&last-shift<=(last===Infinity?last:1),say(i,"head tore at row "+y));
      last=shift;
    });
    const face=f.rows.slice(16,28).map((row,y)=>start(row)-start(rows[y+16]));
    assert.equal(new Set(face).size,1,say(i,"the lean cut through the face"));
    const glasses=rows[21][23]===clasp;
    if(glasses&&!story[i].brow)f.rows.forEach((row,y)=>row.forEach((color,x)=>{
      if(lens(x-face[0]-story[i].turn,y))assert.ok([skin,edge].includes(color),say(i,"hair showed through a lens"));
    }));
    const top=start(f.rows[10])-start(rows[10]);
    assert.ok(Math.abs(top-crown)<=1,say(i,"head jumped"));
    crown=top;
    assert.equal(f.rows.flat().filter(c=>c===edge).length,12,say(i,"both eyes stay visible"));
  });
}

function checkStory() {
  const beats=story.reduce((sum,f)=>sum+f.hold,0);
  const at=phase=>story.findIndex(f=>f.phase===phase);
  assert.ok(story[at("glance")].turn===0&&at("glance")<at("turn"),"eyes should lead the head");
  assert.deepEqual(story[at("return")].gaze,story[0].gaze,"eyes should reach the page first");
  assert.ok((story[0].hold+story.at(-1).hold)/beats>0.5,"most of the time is reading");
  assert.ok(story[at("brow")].hold>=8,"the eyebrow needs time to land");
  assert.equal(story.filter(f=>f.brow).length,1);
}

export async function checkNotice(p) {
  checkStory();
  const {singers,ink}=await p.evaluate(()=>({singers:players,ink:inks}));
  for(const singer of singers)checkSinger(singer,ink);

  await p.click("#reset");
  await p.selectOption("#pose",{label:"Quiet notice"});
  assert.equal(await p.innerText("#count"),"1 / 8");
  assert.match(await p.innerText("#play"),/Play/);
  for(const id of ["ease","ghost","body","rig"])assert.ok(!await p.isVisible("#"+id),id);
  for(const id of ["book","socks"])assert.ok(await p.isVisible("#"+id),id);

  // The eyebrow is one small mark, and nothing below the face ever moves.
  const seen=await p.evaluate(()=>players.map(person=>{
    const shot=(f,more)=>{
      const c=document.createElement("canvas");c.width=c.height=64;
      draw(c,f,{...settings(),person,...more});
      return c.getContext("2d");
    };
    const all=(f,more)=>[...shot(f,more).getImageData(0,0,64,64).data];
    const thumb=f=>{
      const c=document.createElement("canvas");c.width=52;c.height=44;
      draw(c,f,{...settings(),person},true);
      return [...c.getContext("2d").getImageData(0,0,52,44).data];
    };
    const low=f=>shot(f).getImageData(0,34,64,30).data.join();
    const a=all(3),b=all(4),brow=[];
    for(let i=0;i<a.length;i+=4)if([0,1,2].some(k=>a[i+k]!==b[i+k]))brow.push([i/4%64,Math.floor(i/256)]);
    const each=person.notice.map((_,f)=>f);
    return {name:person.name,brow,pixels:each.flatMap(f=>[...all(f),...thumb(f)]),
      hidden:each.every(f=>["ghost","body","ease"].every(id=>
        all(f,{[id]:true}).join()===all(f,{[id]:false}).join())),
      steady:person.notice.every((_,f)=>low(f)===low(0)),
      looks:new Set(person.notice.map((_,f)=>all(f).join())).size,
      props:["none","pillow","robe","mug"].map(prop=>all(4,{prop}).join()).filter((v,i,l)=>l.indexOf(v)===i).length};
  }));
  for(const {name,brow,pixels,hidden,steady,looks,props} of seen){
    assert.ok(hidden,name+" changed with a switch this pose hides");
    assert.equal(createHash("sha256").update(Buffer.from(pixels)).digest("hex").slice(0,16),approved[name],name+" art changed");
    assert.ok(steady,name+" book or feet moved");
    assert.ok(brow.length>=4&&brow.length<=6,name+" eyebrow "+brow.length);
    assert.ok(brow.every(([x,y])=>x>8+eyes[1]&&y<2+20),name+" eyebrow in the wrong place");
    assert.equal(looks,6,name);
    assert.equal(props,4,name+" belongings");
  }

  for(const name of ["June","Kit","Agnes"]){
    await p.selectOption("#singer",name);
    for(const [size,width,height] of [["narrow",320,700],["phone",390,844],["desktop",1152,900]]){
      await p.setViewportSize({width,height});
      await p.locator("#frames button").nth(4).click();
      assert.equal(await p.innerText("#count"),"5 / 8");
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+size);
      await p.screenshot({path:"artifacts/notice-"+name+"-"+size+".png",fullPage:true});
    }
  }

  // Play every frame in order, then let reduced motion stop it.
  await p.setViewportSize({width:390,height:844});
  await p.locator("#frames button").nth(0).click();
  await p.locator("#speed").press("End");
  await p.evaluate(()=>{
    window.visited=[];
    new MutationObserver(()=>visited.push([parseInt($("count").textContent),performance.now()]))
      .observe($("count"),{childList:true});
  });
  await p.emulateMedia({reducedMotion:"no-preference"});
  await p.click("#play");
  await p.waitForFunction(()=>visited.length>=9,null,{timeout:9000});
  const visits=await p.evaluate(()=>visited);
  assert.deepEqual(visits.slice(0,9).map(([f])=>f),[2,3,4,5,6,7,8,1,2]);
  const lasted=f=>{const i=visits.findIndex(([n])=>n===f);return visits[i+1][1]-visits[i][1]};
  assert.ok(lasted(5)>1.5*lasted(4)&&lasted(4)>2*lasted(3),"holds should be felt");
  await p.emulateMedia({reducedMotion:"reduce"});
  await p.waitForFunction(()=>$("play").textContent.includes("Play"));
  const stopped=await p.innerText("#count");
  await p.waitForTimeout(400);
  assert.equal(await p.innerText("#count"),stopped,"reduced motion should stop it");

  const strip=await p.evaluate(()=>{
    const z=4,o=document.createElement("canvas"),g=o.getContext("2d");
    o.width=8*64*z;o.height=players.length*64*z;
    g.imageSmoothingEnabled=false;g.fillStyle=inks.edge;g.fillRect(0,0,o.width,o.height);
    players.forEach((person,y)=>person.notice.forEach((_,f)=>{
      const c=document.createElement("canvas");c.width=c.height=64;
      draw(c,f,{...settings(),person});
      g.drawImage(c,f*64*z,y*64*z,64*z,64*z);
    }));
    return o.toDataURL();
  });
  await writeFile("artifacts/quiet-notice.png",Buffer.from(strip.split(",")[1],"base64"));
  await p.click("#reset");
}
