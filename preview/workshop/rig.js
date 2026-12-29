// Everything here runs at build time. The page receives plain coordinates.
const radians=degrees=>degrees*Math.PI/180;
const mix=(from,to,t)=>from+(to-from)*t;

// Turn a point on a tilted object into a point on the canvas.
export function place({x,y,tilt},[u,v]) {
  const cos=Math.cos(radians(tilt)), sin=Math.sin(radians(tilt));
  return [x+u*cos-v*sin,y+u*sin+v*cos];
}

// Two bones of fixed length have an exact answer, so nothing has to converge.
// The elbow always bends toward the feet.
export const bones=[10,11];
export function reach(shoulder,wrist) {
  const [upper,lower]=bones, target=wrist.map(Math.round);
  const dx=target[0]-shoulder[0], dy=target[1]-shoulder[1], span=Math.hypot(dx,dy);
  if(span>upper+lower||span<Math.abs(upper-lower)||!span)throw Error("Unreachable "+target);
  const bend=Math.acos((upper*upper+span*span-lower*lower)/(2*upper*span));
  const angle=Math.atan2(dy,dx)+bend;
  const elbow=[shoulder[0]+upper*Math.cos(angle),shoulder[1]+upper*Math.sin(angle)];
  return [shoulder,elbow.map(Math.round),target];
}

// A hood can have claws, clouds or points. Seat its actual silhouette.
function seat(rows,tilt,floor) {
  const cos=Math.cos(radians(tilt)), sin=Math.sin(radians(tilt)), pixels=[];
  for(let j=-27;j<=27;j++)for(let i=-27;i<=27;i++){
    const row=Math.round(16+j*cos-i*sin);
    if(row>=0&&row<=31&&rows[row][Math.round(23+i*cos+j*sin)])pixels.push([i,j]);
  }
  return {tilt,
    x:3-Math.min(...pixels.map(p=>p[0])),
    // Let loose hair and hood tips overlap the cushion.
    y:floor-Math.max(...pixels.filter(([i])=>Math.abs(i)<9).map(p=>p[1]))};
}

// The far shoulder sits higher and behind the torso, the near one in front.
const far={shoulder:[45,30],grip:[8,6],rest:[59,25]};
const near={shoulder:[42,34],grip:[-7,6],rest:[59,31]};

// Holds are measured in beats. A long pause after impact sells the joke.
// "fall" counts equal steps of time, so squaring it gives gravity.
const story=[
  {phase:"read",hold:14,foot:-58,book:[45,10,0]},
  {phase:"sag",hold:5,foot:-58,book:[44,11,-5]},
  {phase:"slip",hold:3,foot:-59,eyes:"closed",book:[42,11,-14]},
  {phase:"fall",hold:0.4,foot:-60,eyes:"closed",fall:1/4,drop:0},
  {phase:"fall",hold:0.4,foot:-61,eyes:"closed",fall:2/4,drop:0.15},
  {phase:"fall",hold:0.4,foot:-61,eyes:"closed",fall:3/4,drop:0.4},
  {phase:"contact",hold:0.6,foot:-68,eyes:"closed",fall:1,drop:0.7},
  {phase:"rest",hold:10,foot:-68,eyes:"closed",fall:1,drop:1},
  {phase:"regrip",hold:3,foot:-65,eyes:"closed",fall:1},
  {phase:"lift",hold:1,foot:-65,eyes:"closed",book:[40,13,-24]},
  {phase:"startle",hold:2,foot:-104,eyes:"wide",book:[46,8,3]},
  {phase:"read",hold:12,foot:-58,book:[45,10,0]}
];

export function recline(rows,tilt,floor) {
  const head=seat(rows,tilt,floor);
  const [fx,fy]=place(head,[0,6]);
  const face={x:Math.round(fx),y:Math.round(fy),tilt};
  const [sx,sy,st]=story.find(step=>step.phase==="slip").book;
  const frames=story.map(({phase,hold,foot,eyes="open",book,fall,drop})=>{
    const at=book?{x:book[0],y:book[1],tilt:book[2]}:{
      x:Math.round(mix(sx,face.x,fall)),
      y:Math.round(mix(sy,face.y,fall*fall)),
      tilt:Math.round(mix(st,tilt,fall*fall))
    };
    // One corner lands first, then the book settles flat.
    if(phase==="contact"){at.y-=1;at.tilt+=9;}
    const holds=drop===undefined;
    const arms=[far,near].map(({shoulder,grip,rest})=>{
      if(holds)return reach(shoulder,place(at,grip));
      const open=place({x:sx,y:sy,tilt:st},grip);
      return reach(shoulder,open.map((value,axis)=>mix(value,rest[axis],drop)));
    });
    return {phase,hold,foot,eyes,book:at,holds,arms};
  });
  return {head,face,frames};
}
