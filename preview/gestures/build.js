import { readFile, writeFile, mkdir } from "node:fs/promises";
import { cast, director } from "../../shared/choir/cast.js";
import { portrait, defaultInks as c } from "../../shared/choir/portraits.js";
import { portraitSvg } from "../../shared/choir/svg.js";
import { themes } from "../../shared/choir/themes.js";

const june = { ...cast()[1], hood: "codex" };
const kit = { ...cast()[2], hood: "claude" };

// Draw each beat on the same grid as the production portraits.
function frame(person, action, beat) {
  const rows = portrait(person);
  const skin = c.skin[person.skin];
  function box(x,y,w,h,ink) {
    for (let j=y;j<y+h;j++) rows[j].fill(ink,x,x+w);
  }
  function star(x,y) {
    box(x-2,y,5,1,c.lemon);
    box(x,y-2,1,5,c.lemon);
    box(x-1,y-1,3,3,c.butter);
  }
  function eyes(dx,dy) {
    for (const x of [17,29]) {
      box(x-1,20,2,3,skin);
      box(x-1+dx,20+dy,2,3,c.edge);
    }
  }
  // Move each sleeve with its hand, leaving the hem and shoes in place.
  function sleeve(side,x,y) {
    const left=side==="left";
    box(left?7:33,34,7,8,null);
    box(left?11:33,37,3,4,c.fabric);
    const ox=left?10:36;
    for(let i=0;i<6;i++) {
      const cx=Math.round(ox+(x-ox)*i/5);
      const cy=Math.round(37+(y-37)*i/5);
      box(cx-2,cy-2,5,5,c.fabric);
    }
  }
  if (action === "book") {
    eyes(beat === 1 ? 1 : -1, 2);
    const top = beat === 2 ? 25 : 28;
    sleeve("left",11,top+8);
    sleeve("right",35,top+8);
    for (let x=10;x<37;x++) {
      const y=top+Math.floor((13-Math.abs(23-x))/4);
      box(x,y,1,12,c.ink);
      box(x,y+1,1,2,c.fabric);
      box(x,y+3,1,8,x<23 ? c.sea : c.blue);
    }
    box(23,top+5,1,10,c.shade);
    box(29,top+2,2,6,c.pink);
    for (const x of [9,34]) box(x,top+6,4,4,skin);
  }
  if (action === "pencil") {
    eyes(-1,-2);
    sleeve("right",35,34);
    for(let i=0;i<13;i++) {
      const x=31+Math.floor(i/2);
      box(x,25+i,3,1,i<2?c.ink:i<4?c.fabric:i>10?c.pink:c.lemon);
    }
    box(33,32,5,4,skin);
    if(beat>0) star(42,beat===2?10:13);
  }
  if (action === "cup") {
    eyes(0,1);
    const y=beat===1?27:31;
    sleeve("left",14,y+8);
    sleeve("right",30,y+8);
    box(26,y+2,6,7,c.mint);
    box(27,y+4,3,3,c.shade);
    box(14,y,14,11,c.mint);
    box(14,y,14,2,c.fabric);
    box(16,y,10,1,c.shade);
    box(19,y+5,5,2,c.fabric);
    box(20,y+4,3,4,c.fabric);
    for(const x of [12,28]) box(x,y+6,5,4,skin);
    if(beat!==1) for(let i=0;i<7;i++)
      box(14+Math.round(Math.sin(i+beat)),y-2-i,1,1,c.fabric);
  }
  if (action === "peek") {
    eyes(-2,0);
    sleeve("right",36,31);
    for (const row of rows) row.unshift(...Array(beat===1?3:8).fill(null));
    for (const row of rows) row.length=48;
    box(43,0,5,48,c.shade);
    box(42,0,1,48,c.pleat);
    box(40,30,5,4,skin);
    box(41,35,4,2,skin);
  }
  if(action==="ready") {
    eyes(0,0);
    sleeve("left",11,30);
    box(9,27,5,5,skin);
    box(10,24,2,4,skin);
    if(beat===1) star(4,21);
  }
  return portraitSvg(rows);
}
const scenes = [
  [june,"book","Nose in a book","Reading the recipe","I’m looking for the bit about resting overnight.",[0,1,2,1]],
  [june,"pencil","A thought","Writing a reply","What if we made the dough tonight and baked it in the morning?",[0,0,1,2]],
  [kit,"peek","Popping in","Kit left a note","I found the margin note. “Double the cinnamon.”",[0,1,1,1]],
  [kit,"cup","Tea break","Waiting for the timer","The dough has another ten minutes to rise.",[0,1,1,2]],
  [june,"ready","One small question","Waiting for Cami","Do you want the first batch ready before everyone wakes up?",[0,1,0,0]],
].map(([person,action,title,status,line,beats])=>({
  name:person.name,title,status,line,frames:beats.map(beat=>frame(person,action,beat)),
}));
const template=await readFile("preview/gestures/page.html","utf8");
const palette=Object.entries(themes.Midnight).map(([key,val])=>"--"+key+":"+val).join(";");
await mkdir("artifacts",{recursive:true});
await writeFile("artifacts/gestures.html",template.replace("/*palette*/",palette)
  .replace("/*cami*/",()=>portraitSvg(portrait(director())))
  .replace("/*scenes*/",()=>JSON.stringify(scenes)));
