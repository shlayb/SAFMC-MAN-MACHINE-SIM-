// SPDX-License-Identifier: GPL-3.0-only
// Dipakai web/mesin.html. Simulator misi memakai portingnya di src/physics/hookRig.js.
// Fisika terbang dan cantolan payload. Satuan SI (meter, kg, detik), sumbu Z ke atas.
// Tiap payload adalah benda tegar 6 derajat kebebasan: m a = jumlah gaya, I w' = jumlah momen.
// Pengait carrier hanya BERSENTUHAN dengan hook (tidak dilem). Gaya kontak yang sama besar
// dan berlawanan arah diberikan ke unit drone, sesuai hukum Newton ketiga.
(function(root){
'use strict';
const G=9.81,RAD=Math.PI/180,mm=.001;
const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],mul=(a,k)=>[a[0]*k,a[1]*k,a[2]*k];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],len=a=>Math.hypot(a[0],a[1],a[2]);
const mat=q=>{const[x,y,z,w]=q;return[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w),2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w),2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]};
const rot=(R,v)=>[R[0]*v[0]+R[1]*v[1]+R[2]*v[2],R[3]*v[0]+R[4]*v[1]+R[5]*v[2],R[6]*v[0]+R[7]*v[1]+R[8]*v[2]];
const unrot=(R,v)=>[R[0]*v[0]+R[3]*v[1]+R[6]*v[2],R[1]*v[0]+R[4]*v[1]+R[7]*v[2],R[2]*v[0]+R[5]*v[1]+R[8]*v[2]];
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

// Ukuran (mm) di kerangka arena; dipakai juga oleh penggambar supaya bentuk dan fisika sama
const DIM={
 com:[72,-15.8,31],            // titik berat payload + carrier di koordinat slider kelompok CCW
 box:[13.3,136.5,-29.6,-2.2,0,61.2],
 // Pengait mendatar berbentuk elips yang memanjang ke depan (searah payload), koordinat slider kelompok CCW:
 // pusat, setengah panjang, setengah lebar lubang, tebal dinding, tinggi. Kelompok CW memakai cerminannya.
 oval:{x:4,y:-22,a:18,b:13.8,wall:2,h:4},loopZ:85, // sisi bawah oval 83 mm, ujung hook 0 derajat 72,9 mm: celah 1 cm
 barR:1,
 // Hook sebagai kapsul pada bidangnya: [jarak radial dari 69,3 mm, jarak dari poros servo]
 hook:[[15,9],[25,12.2],[30.2,17.5],[32,22],[32.5,28]],hookR:2.6,hub:[[13.9,-1.5],[13.9,7.5]],hubR:3.4,
 lip:[[11.6,9],[11.6,14.8]],lipR:1.2, // bibir penahan (tambahan pada hook): mencegah pengait merosot ke arah servo
 axis:[69.3,42.9],
 up:0,open:125,                // sudut servo: bawaan menghadap ke atas, dan melepas
 origin:140,                   // titik berat unit terbang, tinggi di arena saat parkir
 topBase:[34,121,65,23.9],shell:[34,124,69.3,26]};
// garis tengah dinding elips sebagai poligon
DIM.loop=[];{const o=DIM.oval,w=o.wall/2;for(let i=0;i<16;i++){const t=2*Math.PI*i/16;DIM.loop.push([o.x+(o.a+w)*Math.cos(t),o.y+(o.b+w)*Math.sin(t)])}}
const SEG=[...DIM.hook.slice(1).map((w,i)=>[DIM.hook[i],w,DIM.hookR]),[...DIM.hub,DIM.hubR],...(DIM.lip?[[...DIM.lip,DIM.lipR]]:[])];
const C15=Math.cos(15*RAD),S15=Math.sin(15*RAD);

// Jarak kuadrat terdekat antara batang p-q dan ruas hook u-w (hook terletak di bidang z = 0).
// cp = vektor dari hook ke batang, lalu titik terdekat di hook
const cp=[0,0,0,0,0];
function segseg(p,q,u,w){const d1x=q[0]-p[0],d1y=q[1]-p[1],d1z=q[2]-p[2],d2x=w[0]-u[0],d2y=w[1]-u[1],rx=p[0]-u[0],ry=p[1]-u[1],rz=p[2];
 const a=d1x*d1x+d1y*d1y+d1z*d1z,e=d2x*d2x+d2y*d2y,f=d2x*rx+d2y*ry,c=d1x*rx+d1y*ry+d1z*rz,b=d1x*d2x+d1y*d2y,den=a*e-b*b;
 let s=den>1e-9?clamp((b*f-c*e)/den,0,1):.5,t=(b*s+f)/e;if(t<0){t=0;s=clamp(-c/a,0,1)}else if(t>1){t=1;s=clamp((b-c)/a,0,1)}
 cp[3]=u[0]+d2x*t;cp[4]=u[1]+d2y*t;cp[0]=p[0]+d1x*s-cp[3];cp[1]=p[1]+d1y*s-cp[4];cp[2]=p[2]+d1z*s;return cp[0]*cp[0]+cp[1]*cp[1]+cp[2]*cp[2]}
function frustum(p,z0,z1,a0,a1){ // kerucut segi enam padat: arah dan dalam tembusan (mm)
 if(p[2]<=z0||p[2]>=z1)return null;const s=(a0-a1)/(z1-z0),ca=1/Math.hypot(1,s),ap=a0-(p[2]-z0)*s;let h=-1e9,n=null;
 for(let i=0;i<6;i++){const t=(30+60*i)*RAD,c=Math.cos(t),e=Math.sin(t),q=p[0]*c+p[1]*e;if(q>h){h=q;n=[c,e]}}
 const side=(ap-h)*ca;if(side<=0)return null;const low=p[2]-z0,up=z1-p[2],m=Math.min(side,low,up);
 return m===side?[n[0]*ca,n[1]*ca,s*ca,m]:m===low?[0,0,-1,m]:[0,0,1,m]}

function create(opt){
 const o=Object.assign({mBag:.085,mCar:.025,mDrone:1},opt),m=o.mBag+o.mCar;
 const S={t:0,mode:'dock',opt:o,hooks:[],bodies:[],mu:.2,
  d:{p:[0,0,DIM.origin*mm],v:[0,0,0],q:[0,0,0,1],w:[0,0,0],m:o.mDrone,I:[.007,.007,.011]},
  goal:[0,0,DIM.origin*mm],ref:[0,0,DIM.origin*mm],rv:[0,0,0],load:[0,0,0],int:[0,0,0],thrust:0,tilt:0};
 for(let i=0;i<6;i++)S.hooks.push({phi:30+60*i,b:0,goal:0});
 const[x0,x1,y0,y1,z0,z1]=DIM.box,a=(x1-x0)*mm,b=(y1-y0)*mm,c=(z1-z0)*mm,I=[m/12*(b*b+c*c),m/12*(a*a+c*c),m/12*(a*a+b*b)];
 for(const g of[1,-1])for(let j=0;j<6;j++){
  const s=-g,k=60*j+15*g,com=[DIM.com[0],DIM.com[1]*s,DIM.com[2]],loc=p=>mul(sub([p[0],p[1]*s,p[2]],com),mm);
  const lp=DIM.loop.map(([x,y])=>loc([x,y,DIM.loopZ]));
  const cs=[];for(const x of[x0,x1])for(const y of[y0,y1])for(const z of[z0,z1])cs.push(loc([x,y,z]));
  for(const x of[36,62,88,114])for(const y of[y0,y1])for(const z of[z0,z1])cs.push(loc([x,y,z]));
  S.bodies.push({g,j,k,s,com,m,I,hook:g>0?j:(j+5)%6,dyn:false,on:false,rest:0,force:0,p:[0,0,0],v:[0,0,0],q:[0,0,0,1],w:[0,0,0],lp,lw:lp.map(()=>[0,0,0]),cs})}
 S.place=(b,r)=>{const c=Math.cos(b.k*RAD),e=Math.sin(b.k*RAD),x=r+b.com[0],y=b.com[1];b.p=[(x*c-y*e)*mm,(x*e+y*c)*mm,b.com[2]*mm];b.q=[0,0,Math.sin(b.k*RAD/2),Math.cos(b.k*RAD/2)];b.v=[0,0,0];b.w=[0,0,0]};
 S.wake=g=>S.bodies.forEach(b=>{if(b.g===g&&!b.dyn){b.dyn=true;b.rest=0}});
 S.setHooks=a=>S.hooks.forEach(h=>h.goal=a);
 S.hooked=()=>S.bodies.filter(b=>b.on).length;
 S.takeoff=h=>{if(S.mode==='dock'){S.mode='air';S.int=[0,0,0];S.ref=S.d.p.slice();S.rv=[0,0,0];S.goal=[0,0,(DIM.origin+h)*mm]}};

 const spin=(b,T,h)=>{ // momen di kerangka benda, termasuk suku giroskopik
  const R=mat(b.q),t=unrot(R,T),w=unrot(R,b.w),I=b.I;
  w[0]+=h*(t[0]-(I[2]-I[1])*w[1]*w[2])/I[0];w[1]+=h*(t[1]-(I[0]-I[2])*w[2]*w[0])/I[1];w[2]+=h*(t[2]-(I[1]-I[0])*w[0]*w[1])/I[2];
  b.w=rot(R,w);const[x,y,z,s]=b.q,[a,c,e]=b.w,k=h/2;
  const q=[x+k*(a*s+c*z-e*y),y+k*(c*s+e*x-a*z),z+k*(e*s+a*y-c*x),s-k*(a*x+c*y+e*z)],l=Math.hypot(...q);b.q=q.map(v=>v/l)};

 const sub1=h=>{
  S.t+=h;const d=S.d,Rd=mat(d.q),air=S.mode==='air';let Fd=[0,0,0],Td=[0,0,0];
  for(const k of S.hooks){const e=k.goal-k.b;k.b+=clamp(e,-300*h,300*h)} // servo 300 derajat/detik
  const react=(pt,F)=>{Fd=sub(Fd,F);Td=sub(Td,cross(sub(pt,d.p),F))};
  for(const b of S.bodies){if(!b.dyn)continue;
   const R=mat(b.q);let F=[0,0,-b.m*G],T=[0,0,0],hookN=0;let on=false;
   const vAt=r=>add(b.v,cross(b.w,r)),dvAt=pt=>air?add(d.v,cross(d.w,sub(pt,d.p))):[0,0,0];
   const push=(pt,f)=>{F=add(F,f);T=add(T,cross(sub(pt,b.p),f))};
   // kontak: pegas-redam satu arah (hanya mendorong) + gesekan Coulomb
   const contact=(pt,n,dep,k,c,mu,ov)=>{const vr=sub(vAt(sub(pt,b.p)),ov),vn=dot(vr,n),N=Math.max(0,k*dep-c*vn);if(!N)return null;const vt=sub(vr,mul(n,vn)),sp=len(vt),f=sub(mul(n,N),mul(vt,mu*N/(sp+.015)));push(pt,f);return[f,N]};
   // 1. batang pengait terhadap hook: semua pasangan kapsul diperiksa di kerangka hook
   const hk=S.hooks[b.hook],c=Math.cos(hk.phi*RAD),e=Math.sin(hk.phi*RAD),cb=Math.cos(hk.b*RAD),sb=Math.sin(hk.b*RAD);
   const A=add(d.p,rot(Rd,[DIM.axis[0]*c*mm,DIM.axis[0]*e*mm,(DIM.axis[1]-DIM.origin)*mm])),X=rot(Rd,[c,e,0]),Y=rot(Rd,[e*sb,-c*sb,cb]),Z=cross(X,Y);
   if(len(sub(b.p,A))<.2){const W=b.lw,n=b.lp.length;for(let i=0;i<n;i++){const q=sub(add(b.p,rot(R,b.lp[i])),A);W[i][0]=dot(q,X)/mm;W[i][1]=dot(q,Y)/mm;W[i][2]=dot(q,Z)/mm}
    for(let i=0;i<n;i++){const p=W[i],q=W[(i+1)%n];if(Math.min(p[0],q[0])>38||Math.min(p[1],q[1])>34||Math.max(p[1],q[1])<-10||Math.min(p[2],q[2])>8||Math.max(p[2],q[2])<-8)continue;
     for(const[u,w,r0]of SEG){const rr=DIM.barR+r0;
      if(Math.max(p[1],q[1])+rr<Math.min(u[1],w[1])||Math.min(p[1],q[1])-rr>Math.max(u[1],w[1])||Math.max(p[0],q[0])+rr<Math.min(u[0],w[0])||Math.min(p[0],q[0])-rr>Math.max(u[0],w[0]))continue;const D=segseg(p,q,u,w);if(D>=rr*rr||D<1e-9)continue;const L=Math.sqrt(D),nx=cp[0]/L,ny=cp[1]/L,nz=cp[2]/L,f=[X[0]*nx+Y[0]*ny+Z[0]*nz,X[1]*nx+Y[1]*ny+Z[1]*nz,X[2]*nx+Y[2]*ny+Z[2]*nz];
      const h=[cp[3]+nx*(rr-DIM.barR),cp[4]+ny*(rr-DIM.barR),nz*(rr-DIM.barR)],pt=[A[0]+(X[0]*h[0]+Y[0]*h[1]+Z[0]*h[2])*mm,A[1]+(X[1]*h[0]+Y[1]*h[1]+Z[1]*h[2])*mm,A[2]+(X[2]*h[0]+Y[2]*h[1]+Z[2]*h[2])*mm];
      const g=contact(pt,f,(rr-L)*mm,1600,3,S.mu,dvAt(pt));if(g){react(pt,g[0]);hookN+=g[1]}}}
    on=b.on}
   b.on=on;b.force+=(hookN-b.force)*Math.min(1,h/.05);
   // 2. sudut dan titik di sepanjang rusuk carrier terhadap lantai, TOP BASE, dan corong
   const low=b.p[2]<.09,cone=b.p[2]<.21&&Math.hypot(b.p[0],b.p[1])<.16,sh=len(sub(b.p,A))<.2;
   if(low||cone||sh)for(let i=0;i<b.cs.length;i++){if(i>=8&&!cone)break;const pt=add(b.p,rot(R,b.cs[i]));
    if(low&&i<8&&pt[2]<0)contact(pt,[0,0,1],-pt[2],1500,3,.4,[0,0,0]);
    if(cone&&pt[2]<.13&&Math.hypot(pt[0],pt[1])<.08){const f=frustum(mul(pt,1000),...DIM.topBase);if(f)contact(pt,[f[0],f[1],f[2]],f[3]*mm,1200,2,.2,[0,0,0])}
    if(i>=8||!sh)continue;const L=unrot(Rd,sub(pt,d.p));if(Math.hypot(L[0],L[1])<.085&&L[2]<0&&L[2]>-.11){const f=frustum([L[0]*1000,L[1]*1000,L[2]*1000+DIM.origin],...DIM.shell);if(f){const n=rot(Rd,[f[0],f[1],f[2]]),x=contact(pt,n,f[3]*mm,1200,2,.2,dvAt(pt));if(x)react(pt,x[0])}}}
   // 3. hambatan udara dan redaman isi beanbag (perkiraan)
   const sp=len(b.v);F=sub(F,mul(b.v,.0055*sp+.004));T=sub(T,mul(b.w,2.5e-4));
   b.v=add(b.v,mul(F,h/b.m));b.p=add(b.p,mul(b.v,h));spin(b,T,h);
   if(!on&&len(b.v)<.012&&b.p[2]<.09&&b.rest>=0){b.rest+=h}else if(b.rest>=0)b.rest=0}
  // unit drone: pengendali memberi gaya dorong sepanjang sumbu badan dan momen kemiringan
  for(let i=0;i<3;i++)S.load[i]+=(Fd[i]-S.load[i])*Math.min(1,h/.08);
  if(!air){S.thrust=0;S.tilt=0;return}
  for(let i=0;i<3;i++){const vm=i<2?S.vmax||.55:S.vz||.18,am=i<2?S.amax||2.2:1,want=clamp(3*(S.goal[i]-S.ref[i]),-vm,vm),ac=clamp(7*(want-S.rv[i]),-am,am);S.rv[i]+=ac*h;S.ref[i]+=S.rv[i]*h}
  const mt=Math.max(d.m,d.m-S.load[2]/G);for(let i=0;i<3;i++)S.int[i]=clamp(S.int[i]+3*(S.ref[i]-d.p[i])*h,-1.5,1.5);
  const ac=[0,1,2].map(i=>clamp(7*(S.ref[i]-d.p[i])+4.5*(S.rv[i]-d.v[i])+S.int[i],-4,4)),want=[mt*ac[0],mt*ac[1],d.m*(ac[2]+G)-S.load[2]];
  const up=[Rd[2],Rd[5],Rd[8]],L=len(want),des=mul(want,1/L),th=clamp(dot(want,up),0,40),er=cross(up,des),yaw=-2*Math.atan2(d.q[2],d.q[3]);
  S.thrust=th;S.tilt=Math.acos(clamp(up[2],-1,1))/RAD;
  let tq=[0,1,2].map(i=>d.I[i]*(320*er[i]-34*d.w[i]));tq[2]+=d.I[2]*30*yaw;
  const F=add(add(mul(up,th),[0,0,-d.m*G]),Fd);F[0]-=.12*d.v[0];F[1]-=.12*d.v[1];
  d.v=add(d.v,mul(F,h/d.m));d.p=add(d.p,mul(d.v,h));spin(d,add(Td,tq),h)};

 const through=b=>{const W=b.lw,n=W.length,h=[[8,3],...DIM.hook];if(!b.dyn)return false;
  const e1=sub(W[5],W[0]),e2=sub(W[10],W[0]),N=cross(e1,e2);
  for(let k=0;k<h.length-1;k++){const a=[h[k][0],h[k][1],0],c=[h[k+1][0],h[k+1][1]+(k===h.length-2?2.6:0),0],da=dot(sub(a,W[0]),N),dc=dot(sub(c,W[0]),N);if(da*dc>0)continue;
   const q=add(a,mul(sub(c,a),da/(da-dc||1))),m=Math.abs(N[0])>Math.abs(N[1])&&Math.abs(N[0])>Math.abs(N[2])?[1,2]:Math.abs(N[1])>Math.abs(N[2])?[0,2]:[0,1];let ins=false;
   for(let i=0,j=n-1;i<n;j=i++){const A=W[i],B=W[j];if((A[m[1]]>q[m[1]])!==(B[m[1]]>q[m[1]])&&q[m[0]]<(B[m[0]]-A[m[0]])*(q[m[1]]-A[m[1]])/(B[m[1]]-A[m[1]])+A[m[0]])ins=!ins}
   if(ins)return true}return false};
 let acc=0;const H=1/1200;
 S.step=dt=>{acc+=Math.min(dt,.05);while(acc>=H){acc-=H;sub1(H)}
  for(const b of S.bodies)b.on=len(sub(b.p,S.d.p))<.4&&through(b);
  if(S.mode==='air'&&S.goal[0]===0&&S.goal[1]===0&&S.goal[2]<=DIM.origin*mm+1e-6&&S.d.p[2]<(DIM.origin+3)*mm&&Math.hypot(S.d.p[0],S.d.p[1])<.004){S.mode='dock';Object.assign(S.d,{p:[0,0,DIM.origin*mm],v:[0,0,0],q:[0,0,0,1],w:[0,0,0]})}};
 return S}
const api={create,DIM,mat,rot,G};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.SIM=api;
})(typeof window!=='undefined'?window:globalThis);
