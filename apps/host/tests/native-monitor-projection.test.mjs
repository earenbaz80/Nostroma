import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/native-monitor.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {nativeMonitorData}=await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
const inventory={memory:{totalGb:64},gpus:[{id:'gpu0',index:0,vramGb:24,unified:false}]};
const instance={id:'one',model:'q2_0',label:'Qwen3.8-Flash-Next',context:32768,gpus:[0],phase:'generating',loadedAt:'2026-10-14T10:00:00Z',metrics:{time:100,live:{state:'generating',prompt_tokens:1000,generated:20,tok_s:12,prefill_tok_s_mean:250,queued:0},engine:{max_context:32768,expert_slots:32,experts:256},hardware:{cpu:30,ram_used:16*1024**3,ram_total:64*1024**3,gpu_mem_used:10*1024**3,gpu_util:80,gpu_temp:60},history:{tok_s:[10,null,12],gpu_mem_used:[9*1024**3,null,10*1024**3]},requests:[{id:'request',time:90,prompt_tokens:1000,reused:500,output_tokens:100,decode_tok_s:10,prompt_ms:2000,duration_s:10}],totals:{requests:1,prompt_tokens:1000,reused:500,output_tokens:100,prompt_ms:2000,decode_ms:10000}}};
test('native facts feed existing charts, context and request history with correct units',()=>{
 const data=nativeMonitorData({instances:[instance],hardware:{gpus:[{index:0}]}},inventory);
 assert.equal(data.outputTps,12);assert.equal(data.context.usedTokens,1020);assert.equal(data.hardware.ramUsedGb,16);assert.equal(data.hardware.gpus[0].memoryUsedGb,10);
 assert.deepEqual(data.history.map(sample=>sample.outputTps),[10,null,12]);assert.deepEqual(data.history.map(sample=>sample.t),[98000,99000,100000]);assert.equal(data.requests[0].promptTps,250);assert.equal(data.totals.cachedTokens,500);
});
test('missing native measurements stay unknown and do not use demo readings',()=>{
 const data=nativeMonitorData({instances:[{...instance,metrics:null}],hardware:{gpus:[{index:0}]}},inventory);
 assert(Number.isNaN(data.outputTps));assert.equal(data.hardware.ramUsedGb,null);assert.equal(data.hardware.gpus[0].utilizationPct,null);assert.equal(data.telemetry.throughput,'unavailable');assert.deepEqual(data.history,[]);assert(Number.isNaN(data.context.usedTokens));
});
test('model scope filters requests and does not add system RAM once per model',()=>{
 const other={...instance,id:'two',model:'other',metrics:{...instance.metrics,time:101,hardware:{...instance.metrics.hardware,ram_used:20*1024**3},requests:[]}};
 const data=nativeMonitorData({instances:[instance,other],hardware:{gpus:[{index:0}]}},inventory,'one');assert.equal(data.requests.length,1);assert.equal(data.requests[0].instanceId,'one');assert.equal(data.hardware.ramUsedGb,20);
});

test('GPU histories retain their device scope and never spread one card reading across multiple GPUs',()=>{
 const two={...inventory,gpus:[...inventory.gpus,{id:'gpu1',index:1,vramGb:24,unified:false}]};
 const data=nativeMonitorData({instances:[instance],hardware:{gpus:[{index:0},{index:1}]}},two);
 assert.deepEqual(data.history[0].gpuIds,['gpu0']);assert.equal(data.history[0].gpus.length,1);assert.equal(data.hardware.gpus[1].utilizationPct,null);
 const split={...instance,gpus:[0,1],metrics:{...instance.metrics,hardware:{...instance.metrics.hardware,gpus:[{index:0,util:40},{index:1,util:80}]}}};
 const across=nativeMonitorData({instances:[split],hardware:{gpus:[{index:0},{index:1}]}},two);
 assert.deepEqual(across.history[0].gpuIds,['gpu0','gpu1']);assert.equal(across.history[0].gpus,undefined);assert.deepEqual(across.hardware.gpus.map(gpu=>gpu.utilizationPct),[40,80]);
});
test('real engine metrics keep finish reasons, conversation cache and a missing expert total',()=>{
 const real={...instance,metrics:{...instance.metrics,engine:{max_context:32768,expert_slots:5390,expert_cache_mib:10735},requests:[
  {id:'cut',time:100,finish:'length',prompt_tokens:91,reused:0,output_tokens:85,decode_tok_s:28.8,prompt_ms:6719.7,duration_s:9.8},
  {id:'stop',time:90,finish:'stop',prompt_tokens:50,reused:10,output_tokens:20,duration_s:1,hit_rate:.85,pcie_share:.1},
  {id:'both',time:80,finish:'cancel',finish_reason:'stop',prompt_tokens:10,reused:0,output_tokens:5,duration_s:1},
 ],conversation_cache:{enabled:true,budget_mib:6144,slots:4,parked:1,bytes:133546820,evictions:0,parks:1,restores:0,last_event:'parked',last_tokens:97,last_at:1797463104.89,requests:104,requests_reused:42,reused_tokens:18158,last_reused:0,last_prompt:91}}};
 const data=nativeMonitorData({instances:[real],hardware:{gpus:[{index:0}]}},inventory);
 assert.equal(data.requests[0].finishReason,'length');assert.equal(data.requests[1].finishReason,'stop');assert.equal(data.requests[2].finishReason,'stop');
 assert.equal(data.requests[0].hitRate,null);assert.equal(data.requests[1].hitRate,.85);assert.equal(data.requests[1].pcieShare,.1);
 assert.equal(data.requests[0].state,'done');assert.equal(data.requests[0].tps,28.8);
 assert.ok(Number.isNaN(data.expertCache.total));assert.equal(data.expertCache.used,5390);assert.equal(data.expertCache.memoryGb,10735/1024);
 assert.equal(data.conversationCache.source,'engine');assert.equal(data.conversationCache.enabled,true);assert.equal(data.conversationCache.parked,1);assert.equal(data.conversationCache.slots,4);
 assert.equal(data.conversationCache.memoryGb,133546820/1024**3);assert.equal(data.conversationCache.budgetGb,6);assert.equal(data.conversationCache.lastEvent,'parked');assert.equal(data.conversationCache.requestsReused,42);assert.equal(data.conversationCache.lastPrompt,91);assert.equal(data.conversationCache.lastReused,0);
 const noCache=nativeMonitorData({instances:[{...instance,metrics:{...instance.metrics,conversation_cache:undefined}}],hardware:{gpus:[{index:0}]}},inventory);
 assert.equal(noCache.conversationCache,undefined);
});
test('finish error marks the request as error and a null finish_reason falls back to finish',()=>{
 const metrics={...instance.metrics,requests:[
  {id:'failed',time:120,finish:'error',prompt_tokens:10,reused:0,output_tokens:0,duration_s:.2},
  {id:'stopped',time:110,finish:'stop',finish_reason:null,prompt_tokens:20,reused:5,output_tokens:10,duration_s:1},
 ]};
 const data=nativeMonitorData({instances:[{...instance,metrics}],hardware:{gpus:[{index:0}]}},inventory);
 const byId=Object.fromEntries(data.requests.map(r=>[r.id,r]));
 assert.equal(byId.failed.state,'error');assert.equal(byId.failed.finishReason,'error');
 assert.equal(byId.stopped.state,'done');assert.equal(byId.stopped.finishReason,'stop');
});
test('a partial or disabled conversation cache keeps only the reported fields',()=>{
 const disabled=nativeMonitorData({instances:[{...instance,metrics:{...instance.metrics,conversation_cache:{enabled:false}}}],hardware:{gpus:[{index:0}]}},inventory).conversationCache;
 assert.equal(disabled.source,'engine');assert.equal(disabled.enabled,false);
 assert.equal(disabled.parked,undefined);assert.equal(disabled.memoryGb,undefined);assert.equal(disabled.budgetGb,undefined);assert.equal(disabled.lastEvent,undefined);
 const partial=nativeMonitorData({instances:[{...instance,metrics:{...instance.metrics,conversation_cache:{enabled:true,parked:1,bytes:1024**3,budget_mib:6144,last_event:null,last_at:'bad'}}}],hardware:{gpus:[{index:0}]}},inventory).conversationCache;
 assert.equal(partial.enabled,true);assert.equal(partial.parked,1);assert.equal(partial.memoryGb,1);assert.equal(partial.budgetGb,6);
 assert.equal(partial.slots,undefined);assert.equal(partial.lastEvent,undefined);assert.equal(partial.lastAt,undefined);
});
