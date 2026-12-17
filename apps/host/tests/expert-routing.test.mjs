import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/expert-routing.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {expertShares}=await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);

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
