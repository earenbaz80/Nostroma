import type {NativeFamily,NativeSize} from './native';
import {tr} from './i18n';
import {nvfp4Version,quantName} from './native-names';
export interface CatalogVersion extends NativeSize{sourceFamily:string;edition:string;images:boolean}
export interface CatalogModel extends Omit<NativeFamily,'sizes'>{sizes:CatalogVersion[]}
export function nativeVersionLabel(model:string,label?:string){const name=quantName(label??model),nv=nvfp4Version(name);if(nv)return tr(nv.name);return tr(({Q2_0:'Fastest',IQ2_XS:'Compact',IQ3_XXS:'Balanced',IQ3_S:'High quality',IQ1_M:'Coding','Gyro-S':'Smallest','Gyro-M':'Small memory'} as Record<string,string>)[name]??name);}
export const catalogVersionLabel=(version:CatalogVersion)=>{const shown=version.label??version.model,label=nativeVersionLabel(version.model,version.label);return [tr(version.edition),label===shown&&version.edition?'':label].filter(Boolean).join(' · ');};
/**
 * Models whose picture files Load fetches by itself (nostroma_control/pictures.py): the Flash-Next GGUF families, which share the original's reader (Swift has its own file).
 * NVFP4 packs and Qwen3.6 keep the installer for their pictures. With these the Load of a model that is on this computer never runs the installer again just
 * because the picture files are missing.
 */
export const PICTURE_FETCH_FAMILIES = ['qwen', 'coder', 'unsloth', 'gyro', 'swift'];
export const fetchesPictures = (version: { sourceFamily?: string } | undefined, packaged: boolean | undefined) => !!version && packaged === true && PICTURE_FETCH_FAMILIES.includes(version.sourceFamily ?? '');
/** The one line that says how a version differs from its neighbours (the three NVFP4 versions); empty for the rest. */
export const versionNote=(model:string)=>{const nv=nvfp4Version(model);return nv?tr(nv.note):'';};
/** One plain sentence per version: what it is good for and what it costs, from the size and family notes in setup.py. */
const VERSION_USE:Record<string,string>={
 Q2_0:'Good for the fastest replies and for a computer with little memory or disk. It is the smallest 2-bit size, so its answers have lower quality than the larger versions.',
 IQ2_XS:'Good for everyday chat when memory or disk space is tight. It gives slightly better answers than Q2_0 and stays close in speed.',
 IQ3_XXS:'Good for balanced general use, from quick questions to harder tasks. It gives better answers than the 2-bit sizes and is slower.',
 IQ3_S:'Good for the best answers on difficult tasks when speed matters less. It matches the full model and needs a 64 GB PC with little else running; it is the slowest version.',
 IQ1_M:'Good for code, tools and pictures on a PC with about 32 GB of RAM. It keeps the coding and tool skills of the Coder model, but is weaker outside coding.',
 'UD-IQ1_M':'Good for the smallest download and light memory use. Around 1 bit gives the lowest quality of the Unsloth sizes, so use it for simple tasks.',
 'UD-Q2_0':'Good for fast, light use on a small setup. Its 2-bit size keeps quality modest; pick a larger version for harder work.',
 'UD-IQ2_XS':'Good for everyday chat with a small download. This 2-bit size gives a little more quality than UD-Q2_0 at close speed.',
 'UD-Q2_K_XL':'Good for low-memory PCs that want more quality than plain 2-bit. Some 3-bit experts improve answers with a modest size increase.',
 'UD-IQ3_XXS':'Good for balanced general use. This 3-bit size gives better answers than the 2-bit versions and needs less memory than the 4-bit ones.',
 'UD-Q3_K_XL':'Good for stronger answers when there is room for a bigger model. It mixes 3-bit and some 4-bit experts for quality above UD-IQ3_XXS.',
 'UD-IQ4_XS':'Good for everyday work, with quality above IQ3_S and below UD-Q4_K_XL. On a PC with less than about 80 GB of RAM, part of it is read from the SSD.',
 'UD-IQ4_XS-v31':'Good for everyday work with quality between IQ3_S and UD-Q4_K_XL. It is a newer Unsloth file with other tensor types; below about 80 GB of RAM, part is read from the SSD.',
 'UD-Q4_K_XL':'Good for the best balance of quality, speed and memory for most people. This 4-bit size sits between UD-IQ4_XS and UD-Q5_K_XL in quality.',
 'UD-Q5_K_XL':'Good for high quality on a PC with about 108 GB of RAM. It is close to Q8_0 in quality and larger than UD-Q4_K_XL.',
 'UD-Q6_K_XL':'Good for very high quality on a large PC with about 118 GB of RAM. This 6-bit size is closer to the full model and heavier than UD-Q5_K_XL.',
 Q8_0:'Good for reference quality on a very large PC with about 136 GB of RAM (192 GB recommended). This 8-bit size keeps every expert at Q8_0 and is the largest version.',
 'Gyro-S':'Good for computers with very little memory (about 28 GB of VRAM and RAM together). It is the smallest option, with lower quality than the 2–3-bit sizes, and Q2_0 is faster.',
 'Gyro-M':'Good for a memory-saving setup of about 35 GB of VRAM and RAM together. It gives about IQ3_XXS quality with about 20% less GPU memory and is slower than Q2_0 on 12 GB cards.',
 NVFP4:'Good for NVIDIA cards, especially RTX 50 cards with FP4 tensor cores. It is the best-quality NVFP4 version (GPTQ) and needs about 80 GB of RAM; other NVIDIA cards run it at 8-bit precision.',
 'NVFP4-NVIDIA':'Good for NVIDIA cards that want the same size and speed as NVFP4. It is NVIDIA\'s own NVFP4 checkpoint with plain rounding, converted for Nostroma; it needs about 80 GB of RAM.',
 'NVFP4-QAD':'Good for slightly faster short prompts on NVIDIA cards, especially RTX 50. This FP4 model was trained for FP4, downloads 102 GB and is converted once (about 20–40 minutes and 110 GB more disk); other NVIDIA cards run it at 8-bit precision.'
};
const QWEN36_USE:Record<string,string>={
 'UD-Q4_K_XL':'Good for everyday Qwen3.6 use on a PC with about 32 GB of RAM. It is 4-bit and the smallest Qwen3.6 size.',
 'UD-Q6_K_XL':'Good for higher quality on a PC with about 44 GB of RAM. This 6-bit size is closer to the full Qwen3.6 model.',
 Q8_0:'Good for the closest to the full Qwen3.6 model on a PC with about 52 GB of RAM. This 8-bit size is the largest Qwen3.6 version.'
};
const QWEN4_USE:Record<string,string>={
 'UD-IQ1_S':'Good for the smallest Qwen4 download and light memory use. Around 1 bit gives the lowest quality of the Qwen4 sizes, so use it for simple tasks.',
 'UD-IQ1_M':'Good for a small Qwen4 download when there is a little more room than UD-IQ1_S. Around 1 bit gives modest quality; pick a larger size for harder work.',
 'UD-IQ2_XXS':'Good for everyday Qwen4 chat when disk or memory is tight. This 2-bit size is the smallest 2-bit Qwen4 version.',
 'UD-IQ2_XS':'Good for everyday Qwen4 chat with a small download. This 2-bit size adds quality over UD-IQ2_XXS at a modest size increase.',
 'UD-IQ2_S':'Good for Qwen4 on a PC with little memory. This 2-bit size is larger than UD-IQ2_XS and smaller than the 3-bit versions.',
 'UD-IQ2_M':'Good for Qwen4 when a 2-bit download is wanted with more room for quality. It is the largest 2-bit Qwen4 version.',
 'UD-Q2_K_XL':'Good for low-memory PCs that want more Qwen4 quality than plain 2-bit. Some 3-bit experts improve answers with a modest size increase.',
 'UD-IQ3_XXS':'Good for balanced Qwen4 use. This 3-bit size gives better answers than the 2-bit versions and needs less memory than the 4-bit ones.',
 'UD-IQ3_S':'Good for stronger Qwen4 answers when speed matters less. This 3-bit size improves on UD-IQ3_XXS.',
 'UD-Q3_K_XL':'Good for stronger Qwen4 answers when there is room for a bigger model. It mixes 3-bit and some 4-bit experts for quality above UD-IQ3_XXS.',
 'UD-IQ4_NL':'Good for everyday Qwen4 work with non-linear 4-bit experts. It is between the 3-bit sizes and UD-Q4_K_XL in size.',
 'UD-IQ4_XS':'Good for everyday Qwen4 work, smaller than UD-Q4_K_XL. On a PC with less RAM than the intake estimate, part of it is read from the SSD.',
 'UD-Q4_K_S':'Good for 4-bit Qwen4 on a PC with slightly less room than UD-Q4_K_XL needs. It is the smaller 4-bit K-quant size.',
 'UD-Q4_K_M':'Good for 4-bit Qwen4 with more quality than UD-Q4_K_S and a smaller download than UD-Q4_K_XL.',
 'UD-Q4_K_XL':'Good for the best balance of quality, speed and memory for most Qwen4 setups. This is the measured Qwen4 size, up to 128K context.',
 'UD-Q5_K_S':'Good for higher Qwen4 quality on a larger PC. It is 5-bit and smaller than UD-Q5_K_XL.',
 'UD-Q5_K_M':'Good for higher Qwen4 quality on a larger PC, between UD-Q5_K_S and UD-Q5_K_XL in size.',
 'UD-Q5_K_XL':'Good for high Qwen4 quality on a PC with about 60 GB of RAM. It is 5-bit and larger than UD-Q4_K_XL.',
 'UD-Q6_K':'Good for very high Qwen4 quality on a large PC. This 6-bit size is smaller than UD-Q6_K_XL.',
 'UD-Q6_K_XL':'Good for very high Qwen4 quality on a large PC with about 73 GB of RAM. This 6-bit size is closer to the full model.',
 'Q8_0':'Good for reference Qwen4 quality on a very large PC. This 8-bit size keeps every expert at Q8_0; on this machine it was measured at 64K context.',
 'UD-Q8_K_XL':'Good for the largest Unsloth Qwen4 size, closest to Q8_0 quality with some larger experts. It needs a very large PC.',
};
const SWIFT_USE='Swift 1.5 is tuned to think less: its authors report 63% fewer thinking tokens and answers 1.8 times sooner.';
/** What a version is good for and its trade-offs, in the person's language. */
export function versionGoodFor(v:{model:string;sourceFamily?:string}):string{
 const model=quantName(v.model);
 if(v.sourceFamily==='qwen36')return tr(QWEN36_USE[model]??'');
 if(String(v.sourceFamily??'').startsWith('qwen4'))return tr(QWEN4_USE[model]??'');
 const base=tr(VERSION_USE[model]??'');
 if(!base)return '';
 return v.sourceFamily==='swift'?`${base} ${tr(SWIFT_USE)}`:base;
}
/** Display groups are distinct from the engine's installation family IDs. */
export function nativeCatalogModels(families:NativeFamily[]):CatalogModel[]{
 if(!families.length)return[];
 const groups:CatalogModel[]=[{family:'qwen3.8',title:'Qwen3.8-Flash-Next',about:'',experimental:false,images:false,sizes:[]},{family:'qwen3.6',title:'Qwen3.6-35B-A3B',about:'',experimental:false,images:false,sizes:[]}];
 for(const family of families){
  if(family.feed){groups.push({family:family.family,title:family.title,about:family.about??'',experimental:false,images:family.images,available:family.available,unavailable_reason:family.unavailable_reason,feed:true,...(family.context?{context:family.context}:{}),...(family.shape?{shape:family.shape}:{}),sizes:family.sizes.map(size=>({...size,sourceFamily:family.family,edition:'',images:family.images}))});continue;}
  const target=/qwen3[._-]?6|35b[-_]?a3b/i.test(family.title+' '+family.family)?groups[1]:['qwen','swift','coder','unsloth','gyro'].includes(family.family)||/qwen3[._-]?8|flash.next/i.test(family.title)?groups[0]:undefined;
  if(!target)continue;
  const edition=target===groups[0]?({swift:'Swift 1.5',coder:'Coder',unsloth:'Unsloth',gyro:'Gyro'} as Record<string,string>)[family.family]??'':'';
  target.images ||= family.images;
  target.sizes.push(...family.sizes.map(size=>({...size,sourceFamily:family.family,edition,images:family.images})));
 }
 return groups;
}

/** Where the first-run model step starts: a version already on this computer and ready (the recommended one if it is among them), else the catalog's recommendation. Null when neither is in the list (the caller then keeps its own fallback). */
export function startingChoice(families:CatalogModel[],readyIds:string[],pick?:{family?:string|null;model?:string|null}|null):{family:string;size:string}|null{
 const ready=new Set(readyIds);
 const recommended=pick?.family&&pick.model?families.flatMap(f=>f.sizes.filter(s=>s.model===pick.model&&(s.sourceFamily===pick.family||f.family===pick.family)).map(s=>({family:f.family,size:s.id}))):[];
 const have=recommended.find(r=>ready.has(r.size))??families.flatMap(f=>f.sizes.filter(s=>ready.has(s.id)).map(s=>({family:f.family,size:s.id})))[0];
 return have??recommended[0]??null;
}
