// Each scene shares the same 44px ledge. The feet pivot around a fixed knee.
const lessons = [
  "",
  "Watch the tucked toe. A two-pixel wiggle is enough to show someone getting comfortable.",
  "The elbow stays on the ledge. The back foot traces an arc while the singer reads.",
  "Watch the heels take turns. Moving the second kick two frames later keeps the feet from marching together.",
  "Turn on Arm joints and step through the frames. The hands follow the book until it slips. The elbows find their own way. Frame 8 is entirely intentional.",
  "Watch the eyes. They leave the page before the head turns, and they get back to it first. The book and feet stay still. The raised eyebrow gets the longest look."
];

const support=s=>s.person.recline[s.prop==="pillow"||s.prop==="robe"?"propped":"flat"];
const noticing=s=>s.pose===5;
// These two tell a story with its own timing. Every other pose loops over eight.
const reading=s=>noticing(s)?s.person.notice:
  s.pose===4 && s.book?support(s).frames:null;
const beats=s=>reading(s)?.length??8;

function lounge(rect, s, index, ghostOnly=false) {
  const {person,pose,prop,body,book}=s;
  const c=inks, skin=person.skin;
  const beat=i=>(s.ease?curved:linear)[(i+8)%8];
  const swing=beat(index), scene=reading(s)?.[index];
  const put=rect, dot=(x,y,color)=>rect(x,y,1,1,color);
  function oval(x,y,w,h,color){
    for(let j=-h;j<=h;j++){
      const r=Math.round(w*Math.sqrt(1-j*j/(h*h)));
      rect(x-r,y+j,r*2+1,1,color);
    }
  }
  function head(x,y,angle=0){
    const a=angle*Math.PI/180, cos=Math.cos(a), sin=Math.sin(a);
    for(let j=-27;j<=27;j++)for(let i=-27;i<=27;i++){
      const row=Math.round(16+j*cos-i*sin);
      if(row<0||row>31)continue;
      const col=Math.round(23+i*cos+j*sin);
      let color=person.rows[row][col];
      if(scene && row>=20 && row<=22 && [17,29].some(x=>col>=x-2 && col<=x+1)){
        if(scene.eyes==="closed")color=row===22?c.edge:skin;
        if(scene.eyes==="wide")color=col===17||col===29?c.edge:skin;
      }
      if(color)dot(x+i,y+j,color);
    }
  }
  function sock(x,y,angle){
    const [shade,light,cloth]=dyes[s.dye];
    const a=angle*Math.PI/180, cos=Math.cos(a), sin=Math.sin(a);
    for(let j=-16;j<=16;j++)for(let i=-16;i<=16;i++){
      const u=Math.round(i*cos+j*sin), v=Math.round(j*cos-i*sin);
      const long=pose===4;
      const toe=v>=(long?11:9);
      const left=toe?-5:long?-4:-3;
      if(v<0||v>(long?15:13)||u<left||u>(long?4:3))continue;
      const edge=u===left||u===(long?4:3)||v===(long?15:13);
      const stripe=s.socks&&(v===3||v===4||v===7||v===8);
      dot(x+i,y+j,edge?c.ink:v<2?skin:stripe?light:toe&&v>10?shade:cloth);
    }
  }
  function feet(){
    if(pose===1){
      sock(35,40,-74);
      sock(61,40,74+Math.round(swing*1.5));
    }else if(pose===2){
      sock(69,39,-81);
      sock(68,36,-126+[0,0,0,0,4,10,5,0][index]);
    }else if(pose===3){
      sock(62,37,-159+swing*4);
      sock(73,37,-155+beat(index-2)*4);
    }else{
      sock(61,40,-14);
      sock(62,26,scene?scene.foot:-77+swing*4);
    }
  }
  if(ghostOnly){feet();return}
  function cushion(x,y){
    if(prop!=="pillow"&&prop!=="robe")return;
    const soft=prop==="pillow";
    const color=soft?c.blue:c.iris;
    rect(x-19,y-6,39,7,c.ink);
    rect(x-18,y-6,37,6,color);
    rect(x-16,y-8,33,5,soft?c.sky:c.shoe);
    for(const side of [-1,1]){
      rect(x+side*17-1,y-9,3,5,color);
      rect(x+side*15-1,y-6,2,2,soft?c.fabric:c.pleat);
    }
    if(!soft){
      rect(x-17,y-4,35,1,c.robe);
      rect(x+9,y-8,3,8,c.fabric);
      rect(x+9,y-5,3,2,c.clasp);
    }
  }
  // Tip any upright drawing around its centre without tearing holes in it.
  function tipped({x,y,tilt},size,paint){
    const cells=new Map(), a=tilt*Math.PI/180, cos=Math.cos(a), sin=Math.sin(a);
    paint((u,v,w,h,color)=>{
      for(let j=v;j<v+h;j++)for(let i=u;i<u+w;i++)cells.set(i+","+j,color);
    });
    for(let j=-size;j<=size;j++)for(let i=-size;i<=size;i++){
      const u=Math.round(i*cos+j*sin), v=Math.round(j*cos-i*sin);
      const color=cells.get(u+","+v);
      if(color)dot(x+i,y+j,color);
    }
  }
  function volume(x,y,w,h,rect=put){
    for(let i=-w;i<=w;i++){
      const top=y+Math.floor(3*(1-Math.abs(i)/w));
      rect(x+i,top,1,h,c.ink);
      if(Math.abs(i)===w)continue;
      rect(x+i,top+1,1,2,c.fabric);
      rect(x+i,top+3,1,h-4,i<0?c.iris:c.robe);
    }
    rect(x-1,y+5,2,h-3,c.shade);
    rect(x+Math.floor(w/2),y+2,2,h-2,c.pink);
    if(w>12 && h>10){
      rect(x-w+3,y+6,w-6,1,c.clasp);
      rect(x-w+5,y+9,w-10,1,c.pleat);
    }
  }
  function sleeve(x,y){
    oval(x,y,5,4,c.pleat);
    oval(x,y-1,4,3,c.fabric);
  }
  const hand=(x,y)=>oval(x,y,3,2,skin);
  if(pose===0){
    cushion(31,44);
  }else if(pose===1){
    cushion(41,44);cushion(55,44);
    if(body){
      // Use the dangling singer's complete upper body, including the collar.
      person.rows.forEach((row,y)=>row.forEach((ink,x)=>{
        if(ink)dot(x+25,y,ink);
      }));
      oval(48,40,15,4,c.robe);
    }
    feet();
    if(body){
      for(const side of [-1,1]){
        oval(48+side*12,39,5,5,c.pleat);
        oval(48+side*12,38,4,4,c.fabric);
        sleeve(48+side*12,37);
      }
    }
    if(book)volume(48,30,11,11);
    if(body){hand(37,37);hand(59,37)}
  }else{
    const back=pose===4, prone=pose===3;
    feet();
    if(body && !back){
      oval(54,37,22,7,c.robe);
      oval(53,36,21,6,c.fabric);
      for(const x of [62,66,70])rect(x,33,2,8,c.pleat);
    }
    cushion(25,44);
    if(back){
      const seated=support(s).head;
      const stroke=([ax,ay],[bx,by],r,color)=>{
        const steps=Math.max(Math.abs(bx-ax),Math.abs(by-ay));
        for(let i=0;i<=steps;i++){
          const u=Math.round(ax+(bx-ax)*i/steps),v=Math.round(ay+(by-ay)*i/steps);
          rect(u-r,v-r,2*r+1,2*r+1,color);
        }
      };
      const arm=([shoulder,elbow,wrist],cloth)=>{
        // Outline the skin so a hand never melts into the cheek behind it.
        stroke(elbow,wrist,2,c.ink);
        oval(...wrist,4,3,c.ink);
        stroke(shoulder,elbow,3,c.pleat);
        stroke(shoulder,elbow,2,cloth);
        stroke(elbow,wrist,1,skin);
        hand(...wrist);
      };
      const [farArm,nearArm]=scene?.arms??[];
      if(body){
        if(scene)arm(farArm,c.pleat);
        // A low continuous hem follows the slope from waist to bent knee.
        for(let x=29;x<=66;x++){
          const rise=Math.max(0,x-48);
          const top=32-Math.round(rise*0.64)+Math.max(0,x-61)*2;
          const bottom=43-Math.max(0,x-55);
          rect(x,top,1,bottom-top+1,c.robe);
          rect(x,top,1,bottom-top-1,x===57||x===61?c.pleat:c.fabric);
        }
        if(!scene)sleeve(39,34);
        head(seated.x,seated.y,seated.tilt);
      }
      if(scene){
        tipped(scene.book,14,put=>volume(0,-7,11,12,put));
        if(body){
          arm(nearArm,c.fabric);
          if(s.rig)for(const [shoulder,elbow,wrist] of scene.arms){
            stroke(shoulder,elbow,0,c.ink);
            stroke(elbow,wrist,0,c.ink);
            for(const [u,v] of [shoulder,elbow,wrist]){
              rect(u-1,v-1,3,3,c.ink);dot(u,v,c.mint);
            }
          }
        }
      }
    }else if(prone){
      if(body){
        head(32,20);
        for(const x of [21,43]){sleeve(x,39);hand(x,34)}
      }
      if(book)volume(32,39,12,7);
    }else{
      if(body){
        head(28,20,-18);
        sleeve(18,39);rect(17,32,4,7,skin);hand(19,33);
        sleeve(48,38);
      }
      if(book)volume(52,27,10,12);
      if(body)hand(47,37);
    }
  }
  if(prop==="mug" && pose!==4){
    const x=[51,68,82,82][pose];
    rect(x+6,36,5,5,c.mint);rect(x+7,37,3,3,c.ink);
    rect(x,35,8,9,c.sea);rect(x,35,7,8,c.mint);
    rect(x,35,8,1,c.sky);rect(x+2,38,3,2,c.fabric);
    rect(x+3,40,1,1,c.fabric);
  }
}
