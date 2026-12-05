import {chromium} from 'playwright-core';
const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage({viewport:{width:1024,height:768}});
p.on('pageerror',e=>console.log('ERR',e.message));
await p.goto('file:///workspace/fabric-lab/public/index.html');
for(const sc of ['curtain','flag','drape'])for(const mat of ['silk','cotton','denim','sheer']){
 const r=await p.evaluate(([sc,mat])=>{const f=__fab;f.S.mat=mat;f.S.scene=sc;f.setupScene(sc);f.applyMaterial();
  const out=[];let mx=0;for(let k=0;k<1200;k++){f.step();if(k>240){const m=f.maxStrain()[0];if(m>mx)mx=m;} }
  return {mx:mx.toFixed(3),broken:f.broken,fin:f.maxStrain()[0].toFixed(3)};},[sc,mat]);
 console.log(sc,mat,JSON.stringify(r));
}
await b.close();
