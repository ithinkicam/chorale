import assert from "node:assert/strict";
import {bones,place} from "./rig.js";

const distance=([ax,ay],[bx,by])=>Math.hypot(ax-bx,ay-by);
const corners=[[8,6],[-7,6]];

// What each phase promises about the book, the face and the two hands.
export function checkStory({face,frames},label) {
  const say=(index,text)=>label+" frame "+(index+1)+": "+text;
  const only=name=>frames.filter(f=>f.phase===name);
  const order=frames.map(f=>f.phase).filter((phase,i,all)=>phase!==all[i-1]);
  assert.deepEqual(order,["read","sag","slip","fall","contact","rest","regrip","lift","startle","read"],label);

  frames.forEach(({phase,book,arms},index)=>{
    const loose=["fall","contact","rest"].includes(phase);
    const [far,near]=arms;
    assert.ok(far[0][1]<near[0][1]&&far[0][0]>near[0][0],say(index,"far shoulder sits behind"));
    arms.forEach(([shoulder,elbow,wrist],side)=>{
      assert.deepEqual(shoulder,frames[0].arms[side][0],say(index,"shoulder moved"));
      assert.ok(Math.abs(distance(shoulder,elbow)-bones[0])<1,say(index,"upper arm length"));
      assert.ok(Math.abs(distance(elbow,wrist)-bones[1])<1,say(index,"forearm length"));
      const turn=(elbow[0]-shoulder[0])*(wrist[1]-elbow[1])-(elbow[1]-shoulder[1])*(wrist[0]-elbow[0]);
      assert.ok(turn<0,say(index,"elbow flipped"));
      const gap=distance(wrist,place(book,corners[side]));
      if(!loose)assert.ok(gap<=1,say(index,"hand should hold the book"));
      if(phase==="rest")assert.ok(gap>8,say(index,"hand should have let go"));
    });
  });

  // Gravity: every step down is bigger than the last, until the face stops it.
  const falling=[...only("slip"),...only("fall"),...only("rest")].map(f=>f.book);
  const steps=falling.slice(1).map((book,i)=>book.y-falling[i].y);
  steps.forEach((step,i)=>assert.ok(step>=(steps[i-1]??0),label+" fall slowed: "+steps));
  assert.ok(steps.at(-1)>steps[0]+1,label+" fall never sped up: "+steps);
  falling.slice(1).forEach((book,i)=>assert.ok(book.tilt<falling[i].tilt,label+" tilt went back"));

  const [contact]=only("contact"), [rest]=only("rest");
  assert.ok(distance([contact.book.x,contact.book.y],[face.x,face.y])<=2,label+" missed the face");
  assert.notEqual(contact.book.tilt,rest.book.tilt,label+" landed without settling");
  assert.deepEqual(rest.book,face,label+" should lie flat on the face");
  assert.ok(rest.hold>=10&&only("fall").every(f=>f.hold<1),label+" timing");
  assert.equal(rest.foot,contact.foot,label+" foot should stay still");
  assert.ok(only("startle")[0].book.y<frames[0].book.y,label+" recovery should lift the book");
}
