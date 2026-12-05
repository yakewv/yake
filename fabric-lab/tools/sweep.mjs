import {chromium} from 'playwright-core';
const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage({viewport:{width:800,height:600}});
p.on('pageerror',e=>console.log('ERR',e.message));
await p.goto('file:///workspace/fabric-lab/public/index.html');
for(const [d,it] of [[120,8],[240,5],[240,4],[180,6],[360,3]])for(const mat of ['silk','sheer']){
 const r=await p.evaluate(([d,it,mat])=>{const f=__fab;f.setP(1/d,it);f.S.mat=mat;f.S.scene='curtain';f.setupScene('curtain');f.applyMaterial();
  const t0=performance.now();let mx=0;const n=d*4;for(let k=0;k<n;k++){f.step();if(k>d*2){const m=f.maxStrain()[0];if(m>mx)mx=m;}}
  return {mx:mx.toFixed(3),broken:f.broken,ms:((performance.now()-t0)/4).toFixed(0)};},[d,it,mat]);
 console.log(d,it,mat,JSON.stringify(r));
}
await b.close();
