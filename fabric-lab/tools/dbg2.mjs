import {chromium} from 'playwright-core';
const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage({viewport:{width:800,height:600}});
await p.goto('file:///workspace/fabric-lab/public/index.html');
const r=await p.evaluate(()=>{const f=__fab;f.S.tear=50;f.setupScene('curtain');
 for(let k=0;k<720;k++)f.step();const P=f.P;const a=[];for(let i=14;i<24;i++)a.push([i,P[i*3].toFixed(3),P[i*3+1].toFixed(3),P[i*3+2].toFixed(3)].join(','));return a;});
console.log(r.join('\n'));await b.close();
