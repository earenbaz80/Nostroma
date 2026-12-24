import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,readdirSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {nativeFixture,finishJob} from './helpers/native-fixture.mjs';
test('native instances isolate devices, ports, IDs and private keys; default loading switches one model',async()=>{
 const f=nativeFixture();try{
  await f.control.refresh(true);const load=async args=>{const job=f.control.operation('load',args);const done=await finishJob(f.control,job.id);assert.equal(done.state,'done',done.error);return f.control.resolveInstance(done.result.instanceId);};
  const a=await load({model:'iq2_xs',gpus:[0]}),b=await load({model:'iq3_s',gpus:[1],multiple:true});assert.equal(f.control.state().instances.length,2);assert.notEqual(a.port,b.port);assert.notEqual(a.key,b.key);assert.deepEqual(b.gpus,[1]);assert.throws(()=>f.control.resolveInstance('chat'),/more than one/);assert.throws(()=>f.control.resolveInstance(),/Choose/);
  assert.equal(JSON.stringify(f.control.state()).includes(a.key),false);
  const failed=await finishJob(f.control,f.control.operation('load',{model:'iq3_s',gpus:[99]}).id);assert.equal(failed.state,'error');assert.equal(f.control.state().instances.length,2);
  f.requests.push({instanceId:a.id,state:'generating'});await assert.rejects(f.control.unload(a.id),/Finish/);f.requests.length=0;
  await f.control.unload(b.id);const c=await load({model:'iq2_xs',gpus:[1],multiple:true});assert.equal(c.apiModelId,'iq2_xs--2');const same=await load({model:'iq2_xs',gpus:[1],multiple:true});assert.equal(same.id,c.id);const beforeCount=f.control.state().instances.length;const reloaded=await load({model:'iq2_xs',gpus:[1],multiple:true,values:{parallel:2}});assert.equal(reloaded.id,c.id);assert.equal(reloaded.apiModelId,c.apiModelId);assert.equal(f.control.state().instances.length,beforeCount);assert.deepEqual(f.control.resolveInstance(a.apiModelId).gpus,[0]);
  await load({model:'iq3_s',gpus:[0]});assert.equal(f.control.state().instances.length,1);assert.equal(readdirSync(join(f.directory,'native-instances')).length,1);
 }finally{await f.cleanup();}
});
test('native save preserves unknown fields, credentials and a backup; null restores native defaults',async()=>{
 const f=nativeFixture();try{await f.control.refresh();const original=f.control.settings('iq2_xs');assert.equal(original.values.env.NOSTROMA_TOKEN,'••••••••');f.control.save('iq2_xs',{values:{...original.values,parallel:2,reasoning_budget_tokens:null},mcp:{files:{command:'node',args:['file-server.mjs'],env:{TOKEN:'secret'}}}});
 const saved=JSON.parse(readFileSync(join(f.repo,'nostroma-iq2_xs.json')));assert.deepEqual(saved.unknown_native_key,{preserve:true});assert.equal(saved.env.PATH,'/native/bin');assert.equal(saved.env.NOSTROMA_TOKEN,'private');assert.equal(saved.parallel,2);assert.equal('reasoning_budget_tokens' in saved,false);assert.ok(readFileSync(join(f.repo,'nostroma-iq2_xs.json.bak')));
 assert.equal(f.control.settings('iq2_xs').mcp.files.env.TOKEN,'••••••••');
 }finally{await f.cleanup();}
});
test('a model that reads pictures cannot save lazy loading, and says why; a text model still can (#P0-1)',async()=>{
 const f=nativeFixture();try{await f.control.refresh(true);
  const pictures=f.control.settings('iq2_xs');                                  // the fixture's config carries a vision section
  assert.match(pictures.refused?.lazy_load??'',/^Lazy loading does not work with picture reading\./,'the settings response explains it');
  assert.deepEqual(Object.keys(pictures.refused),['lazy_load'],'nothing else is refused');
  assert.throws(()=>f.control.save('iq2_xs',{values:{...pictures.values,lazy_load:true}}),/Lazy loading does not work with picture reading\./);
  assert.equal(f.control.settings('iq2_xs').values.lazy_load??null,null,'the refusal wrote nothing');
  assert.throws(()=>f.control.save('iq2_xs',{values:{...pictures.values,lazy_load:'yes'}}),/choose on or off/,'the type is checked first');
  const off=f.control.save('iq2_xs',{values:{...pictures.values,lazy_load:false}});
  assert.equal(off.values.lazy_load,false,'turning it off is fine');
  assert.ok(off.refused.lazy_load,'and the row still says why it cannot be turned on');
  const path=join(f.repo,'nostroma-iq3_s.json'),config=JSON.parse(readFileSync(path,'utf8'));
  delete config.vision;writeFileSync(path,JSON.stringify(config,null,2));await f.control.refresh(true);
  const text=f.control.settings('iq3_s');
  assert.deepEqual(text.refused,{},'a text model has no refusal');
  assert.equal(f.control.save('iq3_s',{values:{...text.values,lazy_load:true}}).values.lazy_load,true,'a text model keeps the choice');
 }finally{await f.cleanup();}
});
test('a setting this PC cannot use is disabled with its reason and never saved (#P0-2)',async()=>{
 const f=nativeFixture();try{await f.control.refresh(true);
  f.setHardware({ram_gb:64,gpus:[{index:0,name:'NVIDIA RTX 4090',vendor:'nvidia',vram_gb:24}]});await f.control.refresh(true);
  const one=f.control.settings('iq2_xs');
  assert.deepEqual(Object.keys(one.notApplicable).sort(),['gpu_order','layer_split','split_skip_if_fits'],'one card: the three split rows, and the elastic cache still applies');
  assert.match(one.notApplicable.layer_split,/^This needs two or more graphics cards\./,'the row says why in plain words');
  assert.equal(one.notApplicable.vision_tokens,undefined,'this model reads pictures, so the image limits work');
  assert.throws(()=>f.control.save('iq2_xs',{values:{...one.values,layer_split:'16,32'}}),/two or more graphics cards/,'a change that does nothing is refused');
  assert.equal(f.control.settings('iq2_xs').values.layer_split??null,null,'and wrote nothing');
  const same=f.control.save('iq2_xs',{values:one.values});
  assert.deepEqual(same.notApplicable,one.notApplicable,'saving the rest of the form still works');
  f.setHardware({ram_gb:64,gpus:[{index:0,name:'AMD Radeon RX 7900 XTX',vendor:'amd',vram_gb:24}]});await f.control.refresh(true);
  const radeon=f.control.settings('iq2_xs');
  assert.match(radeon.notApplicable.vram_elastic??'',/^This works on one NVIDIA graphics card/,'the elastic cache is NVIDIA\'s');
  assert.throws(()=>f.control.save('iq2_xs',{values:{...radeon.values,vram_elastic:true}}),/one NVIDIA graphics card/);
  f.setHardware({ram_gb:64,gpus:[{index:0,name:'NVIDIA RTX 4090',vendor:'nvidia',vram_gb:24},{index:1,name:'NVIDIA RTX 4090',vendor:'nvidia',vram_gb:24}]});await f.control.refresh(true);
  const two=f.control.settings('iq2_xs');
  assert.equal(two.notApplicable.layer_split,undefined,'two cards can split');
  assert.deepEqual(Object.keys(two.notApplicable),['vram_elastic'],'and the elastic cache is the one left out');
  assert.throws(()=>f.control.save('iq2_xs',{values:{...two.values,batchMtp:true,parallel:1}}),/draft layer/,'MTP per request with one slot is refused too');
 }finally{await f.cleanup();}
});
test('the keep-loaded mark is a saved setting of its own, not the idle unload (#P0-3)',async()=>{
 const f=nativeFixture();try{await f.control.refresh(true);
  const before=f.control.settings('iq2_xs');
  assert.equal(f.control.state().fields.find(x=>x.id==='keep_loaded').supported,true,'the row is editable on any engine: the engine never reads it');
  assert.equal(before.values.keep_loaded??null,null,'nothing saved yet');
  const saved=f.control.save('iq2_xs',{values:{...before.values,keep_loaded:true}});
  assert.equal(saved.values.keep_loaded,true,'the mark reads back');
  const file=JSON.parse(readFileSync(join(f.repo,'nostroma-iq2_xs.json'),'utf8'));
  assert.equal(file.keep_loaded,true,'written in the model’s own run config');
  assert.equal(file.idle_unload_s??null,null,'the idle unload is a different setting and stays as it was');
 }finally{await f.cleanup();}
});
test('benchmarks retain reported rates and cancellation aborts measurement',async()=>{
 const f=nativeFixture();try{await f.control.refresh();const loaded=await finishJob(f.control,f.control.operation('load',{model:'iq2_xs'}).id);assert.equal(loaded.state,'done');const measured=await finishJob(f.control,f.control.operation('benchmark',{instanceId:loaded.result.instanceId}).id);assert.equal(measured.result.outputTps,41);assert.equal(measured.result.promptTps,1000);assert.equal(f.control.benchmarkReport().source,'engine');
 f.setBenchmarkWait(true);const job=f.control.operation('benchmark',{instanceId:loaded.result.instanceId});await new Promise(r=>setTimeout(r,10));await f.control.cancel(job.id);assert.equal(f.control.state().jobs.find(j=>j.id===job.id).state,'cancelled');assert.equal(f.control.benchmarkReport().outputTps,41);
 }finally{await f.cleanup();}
});
test('the app update is refused before git runs; calibration targets the chosen installed configuration',async()=>{
 const f=nativeFixture();try{await f.control.refresh();const asked=f.calls.length;assert.throws(()=>f.control.operation('update-nostroma'),/App updates are off/);assert.deepEqual(f.calls.slice(asked),[],'the refused update ran nothing (no git status, no pull)');
 const calibrated=await finishJob(f.control,f.control.operation('calibrate',{model:'iq3_s'}).id);assert.equal(calibrated.state,'done',calibrated.error);assert.ok(f.calls.find(c=>c.args[0]==='-c'&&c.args[2].endsWith('nostroma-iq3_s.json')));
 f.setExternal([{port:8080,model:'other'}]);await f.control.refresh(true);const load=await finishJob(f.control,f.control.operation('load',{model:'iq2_xs'}).id);assert.equal(load.state,'error');assert.match(load.error,/outside this UI/);
 }finally{await f.cleanup();}
});

test('cancelling a native load before dispatch preserves the running instance',async()=>{const f=nativeFixture();try{await f.control.refresh();const first=await finishJob(f.control,f.control.operation('load',{model:'iq2_xs',gpus:[0]}).id);const job=f.control.operation('load',{model:'iq3_s',gpus:[1]});await f.control.cancel(job.id);await new Promise(r=>setTimeout(r,20));assert.equal(f.control.state().instances.length,1);assert.equal(f.control.state().instances[0].id,first.result.instanceId);assert.equal(f.control.state().jobs.find(j=>j.id===job.id).state,'cancelled');}finally{await f.cleanup();}});

test('retuning or repairing an installed native model reuses its original data folder',async()=>{const f=nativeFixture();try{await f.control.refresh();await f.control.plan({family:'qwen',model:'IQ2_XS',context:131072});const call=f.rpcCalls.find(c=>c.name==='nostroma_install');assert.equal(call.arguments.data_dir,f.installed.data_folder);assert.equal(call.arguments.confirm,false);}finally{await f.cleanup();}});

test('a model the person pointed at their own GGUF folder keeps that folder for the next load: setup is not asked to download it again (#3199)',async()=>{const f=nativeFixture();try{
 const own=join(f.directory,'my-ggufs');mkdirSync(own,{recursive:true});const shard=join(own,'Qwen3.8-Flash-Next-IQ2_XS-00001-of-00002.gguf');writeFileSync(shard,'x');
 const path=join(f.repo,'nostroma-iq2_xs.json'),config=JSON.parse(readFileSync(path));config.args=['--native',shard,'--max-context','32768'];writeFileSync(path,JSON.stringify(config));
 await f.control.refresh(true);await f.control.plan({family:'qwen',model:'IQ2_XS',context:131072});
 const call=f.rpcCalls.filter(c=>c.name==='nostroma_install').pop();assert.equal(call.arguments.gguf_dir,own);assert.equal(call.arguments.data_dir,undefined,'the person\'s folder is not the data folder');
 await f.control.plan({family:'qwen',model:'IQ3_S',context:131072});const other=f.rpcCalls.filter(c=>c.name==='nostroma_install').pop();assert.equal(other.arguments.gguf_dir,undefined,'a model Nostroma downloaded itself keeps its normal folders');
}finally{await f.cleanup();}});
test('a Qwen4 prepared under the old id (qwen4-ud-q4_k_xl) shows as installed in the catalog and loads by that id',async()=>{
 const catalog={families:[{family:'qwen',title:'Qwen3.8-Flash-Next',about:'Native fixture',images:true,sizes:[{id:'iq2_xs',model:'IQ2_XS',download_gb:68,ram_needed_gb:48,about:'Compact',installed:true}]},{family:'qwen4-35b-a3b',title:'Qwen4 35B A3B',about:'A Qwen4 model',images:false,feed:true,sizes:[{id:'qwen4-35b-a3b-ud-q4_k_xl-qwen4-35b-a3b',model:'UD-Q4_K_XL-qwen4-35b-a3b',download_gb:36.2,ram_needed_gb:51,about:'4-bit',installed:false}]}],contexts:[32768,131072],recommendation:{family:'qwen',model:'IQ2_XS',context:32768}};
 const f=nativeFixture({catalog});
 try{
  f.installed.models.push({model:'qwen4-ud-q4_k_xl',config:'nostroma-qwen4-ud-q4_k_xl.json',model_name:'qwen4-ud-q4_k_xl',context:131072,images:'off',ready:true});
  writeFileSync(join(f.repo,'nostroma-qwen4-ud-q4_k_xl.json'),JSON.stringify({model:'qwen4-ud-q4_k_xl',gpu:0,args:['--max-context','131072'],shape_title:'Qwen4 35B A3B'}));
  await f.control.refresh(true);
  const sizes=f.control.state().catalog.families.flatMap(fam=>fam.sizes);
  const qwen4=sizes.find(s=>s.model==='UD-Q4_K_XL-qwen4-35b-a3b');
  assert.equal(qwen4.id,'qwen4-ud-q4_k_xl','the feed row takes the id of the model already on this computer');
  assert.equal(qwen4.installed,true,'and says it is installed');
  assert.equal(qwen4.catalogId,'qwen4-35b-a3b-ud-q4_k_xl-qwen4-35b-a3b','and keeps the catalog id for the record');
  assert.equal(qwen4.model,'UD-Q4_K_XL-qwen4-35b-a3b','the model name the installer reads stays the same');
  assert.ok(f.control.state().installed.models.some(m=>m.model===qwen4.id&&m.ready),'the installed entry matches the row id, as the Models page expects');
  assert.equal(sizes.find(s=>s.id==='iq2_xs')?.id,'iq2_xs','built-in models keep their ids');
  const job=f.control.operation('load',{model:qwen4.id,resourceProfile:'work',vision:'no'});
  const done=await finishJob(f.control,job.id);
  assert.equal(done.state,'done',done.error);
  assert.ok(f.control.state().instances.some(i=>i.model==='qwen4-ud-q4_k_xl'&&i.status==='ready'),'Load starts the prepared Qwen4');
 }finally{await f.cleanup();}
});
test('every family aligns an older install id to its catalog row, and a local model is not taken for a catalog download',async()=>{
 const size=(id,model)=>({id,model,download_gb:10,ram_needed_gb:10,about:'Size',installed:false});
 const catalog={families:[{family:'qwen',title:'Qwen3.8-Flash-Next',about:'Native fixture',images:true,sizes:[size('iq2_xs','IQ2_XS')]},{family:'gyro',title:'Gyro',about:'Gyro',sizes:[size('gyro-gyro-s','Gyro-S')]},{family:'nvfp4',title:'NVFP4',about:'NVFP4',sizes:[size('nvfp4-nvfp4-nvidia','NVFP4-NVIDIA')]},{family:'unsloth',title:'Unsloth',about:'Unsloth',sizes:[size('unsloth-ud-q4_k_xl','UD-Q4_K_XL')]},{family:'qwen36',title:'Qwen3.6',about:'Qwen3.6',sizes:[size('qwen36-ud-q4_k_xl','UD-Q4_K_XL')]},{family:'qwen4-35b-a3b',title:'Qwen4 35B A3B',about:'Qwen4',images:false,feed:true,sizes:[size('qwen4-35b-a3b-ud-q4_k_xl-qwen4-35b-a3b','UD-Q4_K_XL-qwen4-35b-a3b')]}],contexts:[32768,131072],recommendation:{family:'qwen',model:'IQ2_XS',context:32768}};
 const f=nativeFixture({catalog});
 try{
  for(const model of ['gyro-s','nvfp4-nvidia','ud-q4_k_xl','qwen4-35b-a3b-ud-q4_k_xl']){
   f.installed.models.push({model,config:`nostroma-${model}.json`,model_name:model,context:131072,images:'off',ready:true});
   writeFileSync(join(f.repo,`nostroma-${model}.json`),JSON.stringify({model,gpu:0,args:['--max-context','131072']}));
  }
  await f.control.refresh(true);
  const row=model=>f.control.state().catalog.families.flatMap(fam=>fam.sizes).find(s=>s.model===model);
  assert.equal(row('Gyro-S').id,'gyro-s','a family without the feed flag aligns its old id');
  assert.equal(row('Gyro-S').catalogId,'gyro-gyro-s');
  assert.equal(row('Gyro-S').installed,true);
  assert.equal(row('NVFP4-NVIDIA').id,'nvfp4-nvidia','the family word repeated in the model name is not required in an old id');
  assert.equal(row('NVFP4-NVIDIA').catalogId,'nvfp4-nvfp4-nvidia');
  assert.equal(row('UD-Q4_K_XL-qwen4-35b-a3b').id,'qwen4-35b-a3b-ud-q4_k_xl','a feed row also matches the family prefix before the bare quantization');
  assert.equal(row('UD-Q4_K_XL-qwen4-35b-a3b').catalogId,'qwen4-35b-a3b-ud-q4_k_xl-qwen4-35b-a3b');
  assert.equal(row('UD-Q4_K_XL').id,'unsloth-ud-q4_k_xl','a local model whose id is only the quantization name is not taken for the Unsloth row');
  assert.equal(row('UD-Q4_K_XL').installed,false);
  assert.equal(row('UD-Q4_K_XL').catalogId,undefined);
  assert.equal(row('UD-Q4_K_XL').id,'unsloth-ud-q4_k_xl');
  const sizes=f.control.state().catalog.families.flatMap(fam=>fam.sizes);
  assert.equal(sizes.filter(s=>s.id==='qwen36-ud-q4_k_xl').length,1,'an install whose id already matches the catalog is left alone');
  assert.ok(f.control.state().installed.models.some(m=>m.model==='ud-q4_k_xl'),'the local model keeps its own entry');
 }finally{await f.cleanup();}
});

test('incomplete download folders are listed for deletion and only a listed incomplete download can be removed',async()=>{
 const f=nativeFixture();try{
  const models=join(f.directory,'models'),orphan=join(models,'qwen36-UD-Q4_K_XL'),kept=join(models,'done_model'),used=join(models,'used_model');
  mkdirSync(orphan,{recursive:true});writeFileSync(join(orphan,'model.gguf.part'),'partial');
  mkdirSync(kept,{recursive:true});writeFileSync(join(kept,'model.gguf'),'whole');
  mkdirSync(used,{recursive:true});writeFileSync(join(used,'model.gguf.part'),'partial');
  const cfg=join(f.repo,'nostroma-iq2_xs.json'),config=JSON.parse(readFileSync(cfg,'utf8'));config.args=['--native',join(used,'model.gguf')];writeFileSync(cfg,JSON.stringify(config));
  f.installed.downloads=[{folder:orphan,size_gb:2.3,complete:false,downloading:true},{folder:kept,size_gb:0.5,complete:true,downloading:false},{folder:used,size_gb:1.1,complete:false,downloading:true}];
  await f.control.refresh(true);
  assert.deepEqual(f.control.state().installed.downloads,[{folder:orphan,name:'qwen36-UD-Q4_K_XL',sizeGb:2.3,downloading:true}],'only an incomplete download no installed model uses is offered');
  const bad=await finishJob(f.control,f.control.operation('remove-download',{folder:kept}).id);
  assert.equal(bad.state,'error');
  assert.match(bad.error,/no longer there/);
  assert.equal(existsSync(kept),true,'a folder outside the incomplete list is never removed');
  const job=await finishJob(f.control,f.control.operation('remove-download',{folder:orphan}).id);
  assert.equal(job.state,'done',job.error);
  assert.equal(existsSync(orphan),false,'the partial folder is gone');
  assert.equal(existsSync(used),true,'the installed model folder stays');
  f.installed.downloads=f.installed.downloads.filter(d=>d.folder!==orphan);
  await f.control.refresh(true);
  assert.deepEqual(f.control.state().installed.downloads,[],'the deleted download is no longer listed');
 }finally{await f.cleanup();}
});

test('an unmanaged folder without a .part file (like models/draft) is not listed as an incomplete download',async()=>{
 const f=nativeFixture();try{
  const models=join(f.directory,'models'),draft=join(models,'draft'),stopped=join(models,'qwen36-UD-Q4_K_XL');
  mkdirSync(draft,{recursive:true});writeFileSync(join(draft,'Qwen3.5-0.8B-Q8_0.gguf'),'whole gguf without .done');
  f.installed.downloads=[{folder:draft,size_gb:0.8,complete:false,downloading:false},{folder:stopped,size_gb:2.3,complete:false,downloading:true}];
  await f.control.refresh(true);
  assert.deepEqual(f.control.state().installed.downloads,[{folder:stopped,name:'qwen36-UD-Q4_K_XL',sizeGb:2.3,downloading:true}],'only a real stopped download (.part) is offered');
  assert.equal(existsSync(join(draft,'Qwen3.5-0.8B-Q8_0.gguf')),true,'the unmanaged folder is left on disk');
  const job=await finishJob(f.control,f.control.operation('remove-download',{folder:draft}).id);
  assert.equal(job.state,'error','an unlisted folder cannot be removed from the app');
  assert.equal(existsSync(join(draft,'Qwen3.5-0.8B-Q8_0.gguf')),true,'the unmanaged folder stays untouched');
 }finally{await f.cleanup();}
});
