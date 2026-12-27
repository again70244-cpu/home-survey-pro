/* 3D 商品模式：用 WebGL2 畫出型號模型，投影公式與工作台的 P() 相同。
   回傳的圖框格式與 buildBox 一樣，所以倒影、陰影、雜訊都沿用原本流程。 */
(function(){
"use strict";
const HINGE_X=-332, HINGE_Y=-822, FRONT=-830, MAX=4096;
const KIND={cabinet:0,door:1,glass:2,gasket:3,drum:4,panel:5,drawer:6,hatch:7,feet:8};
const VS=`#version 300 es
in vec3 aPos; uniform float uAng,uK,uF,uCx,uCy,uHc,uZ0,uX0,uSin,uCos,uBx,uBy,uBw,uBh;
out vec3 vM; out float vAng;
void main(){
  vec3 m=aPos/4.0; vM=m; vAng=uAng;
  vec2 d=m.xy-vec2(${HINGE_X}.0,${HINGE_Y}.0); float c=cos(uAng), s=sin(uAng);
  vec3 p=vec3(vec2(${HINGE_X}.0,${HINGE_Y}.0)+vec2(d.x*c+d.y*s, -d.x*s+d.y*c), m.z);
  float sx=p.x*uK*0.1, t=(p.y-(${FRONT}.0))*uK*0.1, h=p.z*uK*0.1;
  float z=uZ0 - sx*uSin + t*uCos, X=uX0 + sx*uCos + t*uSin;
  float n=5.0, f=20000.0;
  gl_Position=vec4(2.0*(uF*X+(uCx-uBx)*z)/uBw - z,
                   z - 2.0*(uF*(uHc-h)+(uCy-uBy)*z)/uBh,
                   z*(f+n)/(f-n) - 2.0*f*n/(f-n), z);
}`;
const FS=`#version 300 es
precision highp float;
in vec3 vM; in float vAng;
uniform int uKind; uniform sampler2D uFront,uLeft,uRight;
uniform vec3 uBody,uAdd; uniform float uGain,uOff,uSideGain,uSideShade,uWZ,uDZ; uniform vec2 uOpen;
out vec4 o;
void main(){
  vec3 n=normalize(cross(dFdx(vM),dFdy(vM)));           // 關門狀態座標的法線
  float c=cos(vAng), s=sin(vAng);
  vec3 nw=vec3(n.x*c+n.y*s, -n.x*s+n.y*c, n.z);
  float lit=0.72+0.34*max(0.0,dot(nw,normalize(vec3(-0.35,-0.8,0.5))));
  vec2 uvF=vec2((vM.x+350.0)/700.0, (1890.0-vM.z)/1875.0);
  vec3 col; float shade=lit;
  bool front = n.y < (uKind==2 ? -0.15 : -0.35);
  bool skin = uKind==1 || uKind==2 || uKind==5 || ((uKind==0||uKind==6||uKind==7) && vM.y < -760.0);
  if(front && skin){
    col=texture(uFront,uvF).rgb; shade=1.0;
    if(uKind==0 && ((uOpen.x>0.5 && distance(vM.xz,vec2(0.0,uWZ))<320.0) ||
                    (uOpen.y>0.5 && distance(vM.xz,vec2(0.0,uDZ))<320.0))) col=uBody*0.92;
  }else if(uKind==0 && abs(n.x)>0.7 && abs(vM.x)>340.0){
    float v=(1890.0-vM.z)/1875.0;
    col = vM.x<0.0 ? texture(uLeft,vec2(-vM.y/780.0,v)).rgb : texture(uRight,vec2((vM.y+780.0)/780.0,v)).rgb;
    col*=uSideGain*(1.0-uSideShade*0.45); shade=1.0;
  }
  else if(uKind==2) col=vec3(0.09,0.10,0.12);
  else if(uKind==3) col=vec3(0.17,0.18,0.19);
  else if(uKind==4) col=vec3(0.46,0.48,0.51);
  else if(uKind==8) col=uBody*0.55;
  else if(uKind==1) col=uBody*1.2;
  else col=uBody;
  col = col*shade*uGain + (uAdd+uOff)/255.0;
  o=vec4(clamp(col,0.0,1.0),1.0);
}`;
let data=null, gl=null, canvas=null, prog=null, loc={}, parts=[], tex={}, front=null;

function b64(s,T){ const b=atob(s), u=new Uint8Array(b.length); for(let i=0;i<b.length;i++) u[i]=b.charCodeAt(i); return new T(u.buffer); }
function img(src){ return new Promise((res,rej)=>{ const i=new Image(); i.onload=()=>res(i); i.onerror=()=>rej(new Error('貼圖載入失敗')); i.src=src; }); }
function shader(type,src){ const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s);
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error('3D 繪圖程式錯誤：'+gl.getShaderInfoLog(s)); return s; }

async function init(d){
  if(data) return front;
  canvas=document.createElement('canvas');
  gl=canvas.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:true,preserveDrawingBuffer:true});
  if(!gl) throw new Error('這台裝置的瀏覽器不支援 3D 模式，請改用去背圖。');
  prog=gl.createProgram();
  gl.attachShader(prog,shader(gl.VERTEX_SHADER,VS)); gl.attachShader(prog,shader(gl.FRAGMENT_SHADER,FS));
  gl.linkProgram(prog);
  if(!gl.getProgramParameter(prog,gl.LINK_STATUS)) throw new Error('3D 繪圖程式錯誤：'+gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  'uAng uK uF uCx uCy uHc uZ0 uX0 uSin uCos uBx uBy uBw uBh uKind uFront uLeft uRight uBody uAdd uGain uOff uSideGain uSideShade uWZ uDZ uOpen'
    .split(' ').forEach(n=>loc[n]=gl.getUniformLocation(prog,n));
  const aPos=gl.getAttribLocation(prog,'aPos');
  parts=d.parts.map(p=>{
    const v=b64(p.v,Int16Array), i=b64(p.i,Uint16Array);
    const vao=gl.createVertexArray(); gl.bindVertexArray(vao);
    const vb=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,vb); gl.bufferData(gl.ARRAY_BUFFER,v,gl.STATIC_DRAW);
    gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos,3,gl.SHORT,false,0,0);
    const ib=gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,i,gl.STATIC_DRAW);
    const lo=[1e9,1e9,1e9], hi=[-1e9,-1e9,-1e9];
    for(let k=0;k<v.length;k+=3) for(let a=0;a<3;a++){ const q=v[k+a]/4; if(q<lo[a])lo[a]=q; if(q>hi[a])hi[a]=q; }
    return {vao,n:i.length,kind:KIND[p.k],door:p.door,lo,hi};
  });
  gl.bindVertexArray(null);
  const ims=await Promise.all([img(d.front),img(d.left),img(d.right)]);
  ['uFront','uLeft','uRight'].forEach((name,u)=>{
    const t=gl.createTexture(); gl.activeTexture(gl.TEXTURE0+u); gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,ims[u]);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.uniform1i(loc[name],u);
  });
  data=d; front=ims[0];
  return front;
}

/* pr 來自工作台的 proj(g)；opt = {open:{w,d} 弧度, sideShade, tone:{g,off,add}} */
function box(pr,opt){
  if(!data) return null;
  const k=pr.Ho/data.h, si=Math.sin(pr.th), co=Math.cos(pr.th);
  const ang=[0,opt.open.w,opt.open.d];
  const project=(x,y,z3)=>{
    const s=x*k*0.1, t=(y-FRONT)*k*0.1, h=z3*k*0.1;
    const z=Math.max(12, pr.z0 - s*si + t*co), X=pr.X0 + s*co + t*si;
    return {x:pr.cx+pr.f*X/z, y:pr.cy+pr.f*(pr.Hc-h)/z};
  };
  let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
  for(const p of parts){
    const a=ang[p.door], c=Math.cos(a), s=Math.sin(a);
    for(let m=0;m<8;m++){
      let x=m&1?p.hi[0]:p.lo[0], y=m&2?p.hi[1]:p.lo[1]; const z=m&4?p.hi[2]:p.lo[2];
      if(a){ const dx=x-HINGE_X, dy=y-HINGE_Y; x=HINGE_X+dx*c+dy*s; y=HINGE_Y-dx*s+dy*c; }
      const q=project(x,y,z);
      if(q.x<x0)x0=q.x; if(q.x>x1)x1=q.x; if(q.y<y0)y0=q.y; if(q.y>y1)y1=q.y;
    }
  }
  x0=Math.floor(x0-2); y0=Math.floor(y0-2);
  const bw=Math.ceil(x1-x0+2), bh=Math.ceil(y1-y0+2);
  if(!(bw>2&&bh>2)||bw>9000||bh>9000) return null;
  const r=Math.min(1,MAX/Math.max(bw,bh));
  canvas.width=Math.max(1,Math.round(bw*r)); canvas.height=Math.max(1,Math.round(bh*r));
  gl.viewport(0,0,canvas.width,canvas.height);
  gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
  gl.useProgram(prog);
  const u=(n,v)=>gl.uniform1f(loc[n],v);
  u('uK',k); u('uF',pr.f); u('uCx',pr.cx); u('uCy',pr.cy); u('uHc',pr.Hc); u('uZ0',pr.z0); u('uX0',pr.X0);
  u('uSin',si); u('uCos',co); u('uBx',x0); u('uBy',y0); u('uBw',bw); u('uBh',bh);
  const lum=(data.body[0]*0.299+data.body[1]*0.587+data.body[2]*0.114);
  gl.uniform3f(loc.uBody,data.body[0]/255,data.body[1]/255,data.body[2]/255);
  gl.uniform3f(loc.uAdd,opt.tone.add[0],opt.tone.add[1],opt.tone.add[2]);
  u('uGain',opt.tone.g); u('uOff',opt.tone.off); u('uSideGain',lum/Math.max(1,data.sideLum)); u('uSideShade',opt.sideShade);
  u('uWZ',data.washerZ); u('uDZ',data.dryerZ);
  gl.uniform2f(loc.uOpen,opt.open.w>0.02?1:0,opt.open.d>0.02?1:0);
  for(const p of parts){
    u('uAng',ang[p.door]); gl.uniform1i(loc.uKind,p.kind);
    gl.bindVertexArray(p.vao); gl.drawElements(gl.TRIANGLES,p.n,gl.UNSIGNED_SHORT,0);
  }
  gl.bindVertexArray(null);
  const c=document.createElement('canvas'); c.width=bw; c.height=bh;
  c.getContext('2d').drawImage(canvas,0,0,bw,bh);
  const hw=data.w*5, back=FRONT+data.d*10;
  const foot=[project(-hw,-780,0),project(hw,-780,0),project(hw,back,0),project(-hw,back,0)];
  return {c,x0,y0,w:bw,h:bh,foot};
}
window.LG3D={init,box};
})();
