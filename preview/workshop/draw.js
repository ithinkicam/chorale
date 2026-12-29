// A frame is a position in time. Each list visits the same two extremes.
const curved = [-6,-4,0,4,6,4,0,-4];
const linear = [-6,-3,0,3,6,3,0,-3];
const dyes = [
  [inks.iris,inks.pleat,inks.shoe],
  [inks.sea,inks.sky,inks.mint],
  [inks.concert,inks.sky,inks.blue]
];

function draw(canvas,index,settings,closeup=false) {
  const {person,dye,ease,body,book,socks,ghost}=settings;
  const ctx=canvas.getContext("2d");
  const rect=(x,y,w,h,color)=>{
    ctx.fillStyle=color;
    ctx.fillRect(x,y,w,h);
  };
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.save();
  const look=noticing(settings)?settings.person.notice[index]:null;
  if(settings.pose && !look){
    if(settings.pose===4)ctx.translate(0,16);
    if(settings.pose===1 && !closeup)ctx.translate(-16,0);
    if(ghost && !closeup){
      ctx.globalAlpha=0.32;
      const count=beats(settings);
      lounge(rect,settings,(index+count-1)%count,true);
      ctx.globalAlpha=1;
    }
    lounge(rect,settings,index);
    ctx.restore();
    return;
  }
  if(closeup)ctx.translate(look?-6:-12,look?0:-28);
  if(settings.prop!=="none")lounge(rect,{...settings,pose:0},index);
  const positions=ease||look?curved:linear;

  function leg(side, swing) {
    // Rotate a rigid stocking around the knee. Sample backwards from
    // each screen pixel so a tilted stripe never develops holes.
    const knee=31+side*6;
    const sin=swing/11, cos=Math.sqrt(1-sin*sin);
    const [shade,light,cloth]=dyes[dye];
    for(let y=0;y<=17;y++){
      for(let x=-15;x<=15;x++){
        const across=Math.round(x*cos-y*sin);
        const down=Math.round(x*sin+y*cos);
        const toe=across-side;
        let ink;
        if(down>=11 && down<=15 && Math.abs(toe)<=5){
          ink=inks.ink;
          if(down<15 && Math.abs(toe)<=4){
            ink=down===11 && toe>=-3 && toe<0 ? light : down<13 ? cloth : shade;
          }
        }else if(down>=0 && down<11 && Math.abs(across)<=4){
          const stripe=socks && down>=3 && (down-3)%5<2;
          ink=Math.abs(across)===4 ? inks.ink : down<3 ? person.skin :
            across===3 ? shade : stripe ? light : cloth;
        }
        if(ink)rect(knee+x,43+y,1,1,ink);
      }
    }
  }
  function pair(frame) {
    // One foot follows a beat later.
    leg(-1,positions[frame]);
    leg(1,positions[(frame+7)%8]);
  }
  if(ghost && !closeup && !look){
    ctx.globalAlpha=0.32;
    pair((index+7)%8);
    ctx.globalAlpha=1;
  }
  pair(look?2:index);
  if(body||look){
    (look??person).rows.forEach((row,y)=>row.forEach((ink,x)=>{
      if(ink)rect(x+8,y+2,1,1,ink);
    }));
    // A single skirt falls lowest between the knees.
    for(let x=17;x<=45;x++){
      const d=Math.abs(x-31);
      const hem=d>=13?43:d>=11?45:d>=8?46:d>=4?47:48;
      const fold=d===4 || d===10 || d>=12;
      rect(x,42,1,hem-41,inks.ink);
      rect(x,42,1,hem-42,fold?inks.pleat:inks.fabric);
    }
  }
  if(book){
    for(let x=20;x<=42;x++){
      const top=31+Math.floor((11-Math.abs(x-31))/3);
      rect(x,top,1,11,inks.ink);
      rect(x,top+1,1,2,inks.fabric);
      rect(x,top+3,1,7,x<31?inks.iris:inks.shoe);
    }
    rect(31,36,1,9,inks.shade);
    rect(37,33,2,7,inks.pink);
    for(const x of [18,41])rect(x,38,4,4,person.skin);
  }
  ctx.restore();
}
