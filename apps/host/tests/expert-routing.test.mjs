import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const built=await build({
 stdin:{
  contents:[
   "import React from 'react';",
   "import { renderToStaticMarkup } from 'react-dom/server';",
   "import { ExpertRouting } from './src/components/ExpertRouting.tsx';",
   "export { expertShares } from './src/lib/expert-routing.ts';",
   "export { setTranslationLanguage } from './src/lib/i18n.ts';",
   "export const render = props => renderToStaticMarkup(React.createElement(ExpertRouting, props));",
  ].join('\n'),
  resolveDir:process.cwd(),
  loader:'ts',
 },
 bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',
 loader:{'.json':'json','.tsx':'tsx'},logLevel:'silent',
});
const dir=mkdtempSync(join(tmpdir(),'nostroma-expert-test-'));
const file=join(dir,'expert.cjs');
writeFileSync(file,built.outputFiles[0].text);
after(()=>rmSync(dir,{recursive:true,force:true}));
const {expertShares,render,setTranslationLanguage}=createRequire(import.meta.url)(file);

test('routed experts split into VRAM, PCIe and CPU shares that add up to one',()=>{
 const mixed=expertShares(.85,.1);
 assert.ok(Math.abs(mixed.vram-.765)<1e-9);assert.equal(mixed.pcie,.1);assert.ok(Math.abs(mixed.cpu-.135)<1e-9);
 assert.ok(Math.abs(mixed.vram+mixed.pcie+mixed.cpu-1)<1e-9);
 assert.deepEqual(expertShares(1,0),{vram:1,pcie:0,cpu:0});
 assert.deepEqual(expertShares(0,0),{vram:0,pcie:0,cpu:1});
 assert.deepEqual(expertShares(.5,null),{vram:.5,pcie:0,cpu:.5});
 const clamped=expertShares(2,3);
 assert.ok(Math.abs(clamped.vram+clamped.pcie+clamped.cpu-1)<1e-9);
 assert.equal(clamped.pcie,1);
});
test('a request without a reported hit rate has no expert routing figure',()=>{
 assert.equal(expertShares(undefined,.2),null);
 assert.equal(expertShares(null,.2),null);
 assert.equal(expertShares(Number.NaN,.2),null);
});
test('ExpertRouting shows the latest three shares and twelve history bars, newest on the right',async()=>{
 await setTranslationLanguage('en');
 const at=index=>new Date(Date.UTC(2026,11,17,10,31,50)-index*60_000).toISOString();
 const request=(id,hitRate,pcieShare,index)=>({
  id,at:at(index),client:'Native engine',endpoint:'/v1/chat/completions',state:'done',
  tokensIn:31,tokensOut:64,durationMs:15800,model:'qwen4-ud-q4_k_xl',
  usageSource:'reported',hitRate,pcieShare,
 });
 const requests=[
  request('1d1a9d37e415',.968,.01,0),
  {...request('cancel',null,null,1),state:'error'},
  ...Array.from({length:13},(_,index)=>request(`hist-${index}`,.9,.02,index+2)),
 ];
 const html=render({requests,phase:'idle'});
 const streams=Object.fromEntries([...html.matchAll(/<div class="mon-exp-stream" data-kind="([^"]+)">[\s\S]*?<strong class="num">([^<]+)<\/strong><\/div>/g)].map(match=>[match[1],match[2]]));
 assert.deepEqual(streams,{vram:'96%',pcie:'1%',cpu:'3%'});
 const bars=[...html.matchAll(/class="mon-exp-bar"[^>]*aria-label="([^"]+)"/g)].map(match=>match[1]);
 assert.equal(bars.length,12,'one bar per finished request in the recent history');
 assert.match(bars.at(-1),/VRAM 96% · PCIe 1% · CPU 3%$/,'the latest request is the rightmost bar');
 assert.match(bars[0],/VRAM 88% · PCIe 2% · CPU 10%$/,'the oldest kept request is the leftmost bar');
 assert.ok(!bars.some(label=>label.includes('cancel')),'a request without hitRate has no bar');
});
