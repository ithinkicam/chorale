// A singer looks up from the page, considers something, and goes back to it.
// The workshop runs this at build time, and the Mac composer when a message arrives.
// `portrait` is passed in, as staging puts every file in one folder.

// The head pivots here. Everything below this row belongs to the body.
export const neck=30;
export const eyes=[16,28];
const eyeRow=20, jaw=28, room=2;
// Clear glass hides the hair behind it, so a whole lens moves with its rim.
export const lens=(x,y)=>eyes.some(eye=>
  Math.abs(y-21)<4&&Math.abs(x-eye-1)<=Math.round(4*Math.sqrt(1-((y-21)/4)**2)));

// Eyes lead in both directions, and the head follows. Holds are in beats.
// "turn" slides the face around the head. "lean" is how far the crown travels.
export const story=[
  {phase:"read",hold:14,turn:0,lean:0,gaze:[0,1]},
  {phase:"glance",hold:3,turn:0,lean:0,gaze:[1,0]},
  {phase:"turn",hold:1,turn:1,lean:1,gaze:[1,0]},
  {phase:"look",hold:4,turn:2,lean:2,gaze:[1,0]},
  {phase:"brow",hold:9,turn:2,lean:2,gaze:[1,0],brow:true},
  {phase:"look",hold:3,turn:2,lean:2,gaze:[1,0]},
  {phase:"return",hold:1,turn:1,lean:1,gaze:[0,1]},
  {phase:"read",hold:12,turn:0,lean:0,gaze:[0,1]}
];

// Separate the features from the face, so they can move without the hair.
function layers(person,ink,portrait) {
  const skin=ink.skin[person.skin];
  const full=portrait(person), plain=portrait({...person,glasses:false});
  const wipe=(x,y,from)=>{plain[y][x]=plain[from][x]};
  for(const x of eyes)for(let y=eyeRow;y<eyeRow+3;y++)
    for(const side of [0,1])wipe(x+side,y,eyeRow-1);
  for(let y=24;y<=27;y++)for(let x=11;x<=35;x++)
    if(plain[y][x]===ink.blush||x>=20&&x<=26)wipe(x,y,23);
  const features=[];
  for(let y=0;y<=neck;y++)full[y].forEach((color,x)=>{
    if(person.glasses&&lens(x,y))features.push([x,y,color===ink.edge?skin:color]);
    else if(color!==plain[y][x]&&color!==ink.edge)features.push([x,y,color]);
  });
  return {plain,features};
}

export function notice(person,ink,portrait) {
  const {plain,features}=layers(person,ink,portrait), skin=ink.skin[person.skin];
  return story.map(({phase,hold,turn,lean,gaze,brow=false})=>{
    const face=plain.slice(0,42).map(row=>[...row]);
    for(const [x,y,color] of features){
      // A cheek disappears around the far side. Glasses sit in front of hair.
      if(color===ink.blush&&plain[y][x+turn]!==skin)continue;
      face[y][x+turn]=color;
    }
    for(const x of eyes)for(let y=0;y<3;y++)
      for(const side of [0,1])face[eyeRow+gaze[1]+y][x+turn+gaze[0]+side]=ink.edge;
    if(brow){
      const y=18, x=eyes[1]+turn;
      for(let i=-1;i<4;i++)face[y+(i<0?1:0)][x+i]=ink.roots[person.hair];
    }
    // Slide whole rows, so nothing changes size. The face stays in one piece.
    const rows=face.map((row,y)=>{
      const shift=y<jaw?Math.ceil(lean*(jaw-y)/neck):0;
      return [...Array(shift).fill(null),...row,...Array(room-shift).fill(null)];
    });
    return {phase,hold,rows};
  });
}
