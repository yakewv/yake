import {chromium} from 'playwright-core';
const [sc,mat]=process.argv.slice(2);
const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage({viewport:{width:800,height:600}});
await p.goto('file:///workspace/fabric-lab/public/index.html');
const r=await p.evaluate(([sc,mat])=>{const f=__fab;f.S.tear=50;f.S.mat=mat;f.S.scene=sc;f.setupScene(sc);f.applyMaterial();
 const o=[];for(let k=0;k<1200;k++){f.step();if(k%200===199)o.push(JSON.stringify(f.maxStrain()));}return o;},[sc,mat]);
console.log(r.join('\n'));await b.close();
