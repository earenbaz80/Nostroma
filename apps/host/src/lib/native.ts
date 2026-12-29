import { useEffect, useSyncExternalStore } from 'react';
import { api } from './client';
import { tr } from './i18n';
import type { Hardware, RuntimeModels } from './types';
export interface GpuChoiceOption {key:string;cards:number[];label:string;verdict:'fits'|'tight'|'spills'|'unknown';words:string;notes:string[];recommended:boolean}
export interface GpuChoice {options:GpuChoiceOption[];recommended:string|null;ignored:{name?:string;why_ignored:string}[];cards:number}
export interface NativeSize {/** The first engine that reads this size's files (the catalog), and whether the installed engine is older: the screen then says "needs a newer engine" and offers the update. */engine_min?:string|null;needsNewerEngine?:boolean;id:string;model:string;/** The name a person reads where the catalog key differs (feed Q8_0-nostra1-tiny -> Q8_0); model stays the key. */label?:string;about:string;download_gb:number;ram_needed_gb:number;experts_gb:number;on_this_pc:string|null;/** The files without the lookup table (the download minus the n-gram / PLE / Engram file): what the fit label and the "Needs" figure use. */fit_gb?:number|null;/** Qwen3.6: its own context rule (nostroma_control/own_path_fit.py via the catalog, #5715). */context_fit?:import('./native-fit').ContextFit|null;installed:boolean;gpu_options?:GpuChoice|null;images?:boolean;imagesCapable?:boolean;}
export interface NativeFamily {family:string;title:string;about:string;experimental:boolean;images:boolean;sizes:NativeSize[];/** A feed model's own context limit (Nostra1-Tiny: 4096): the conversation context offers only this size. */context?:number;/** A model-shape family runs on its own engine, which has no tunable settings (Nostra1-Tiny: nostra1_tiny). */shape?:string;/** A model of the signed update feed (shown after the built-in ones); `available:false` = this engine does not run it, `unavailable_reason` says so in plain words. */feed?:boolean;available?:boolean;unavailable_reason?:string}
export interface NativeField {id:string;label:string;group:string;type:'number'|'boolean'|'string'|'enum'|'array';min?:number;max?:number;choices?:string[];hint?:string;supported?:boolean}
export interface NativeInstallPart {kind?:string;name?:string;state?:string;done_gb?:number;total_gb?:number;files_done?:number;files_total?:number}
export interface NativeInstallResult {phase?:string;label?:string;step?:string;running?:boolean;parts?:NativeInstallPart[];download?:{done_gb?:number;total_gb?:number;remaining_gb?:number;percent?:number;file?:string};engine?:{details?:string|null}|null;[key:string]:unknown}
export interface NativeJobResult {install?:NativeInstallResult;outputTps?:number|null;promptTps?:number|null;model?:string;at?:string;settings?:string;[key:string]:unknown}
export interface NativeJobProgress {stage?:string;pct?:number;etaSeconds?:number|null;since?:string;preflight?:unknown;[key:string]:unknown}
export interface NativeDeviceReading {index?:number;util?:number|null;mem_used?:number|null;mem_total?:number|null;temp?:number|null;power?:number|null;power_limit?:number|null;pcie_rx_mb?:number|null;pcie_gen?:number|null;pcie_gen_max?:number|null;pcie_width?:number|null}
export interface NativeHardwareGpu extends NativeDeviceReading {index:number}
export interface NativeLiveMetrics {state?:string;running?:number;queued?:number;tok_s?:number;prefill_tok_s_mean?:number;prompt_tokens?:number;generated?:number;max_tokens?:number;prompt_read?:number;prompt_total?:number}
export interface NativeEngineMetrics {max_context?:number;expert_slots?:number;experts?:number;expert_cache_mib?:number;drafting_note?:string}
export interface NativeHardwareMetrics {cpu_pct?:number;cpu?:number;gpu_util?:number;gpu_mem_used?:number;gpu_mem_total?:number;gpu_temp?:number;gpu_power?:number;gpu_power_limit?:number;gpu_pcie_rx_mb?:number;gpu_pcie_gen?:number;gpu_pcie_gen_max?:number;gpu_pcie_width?:number;disk_read_mb?:number;disk_write_mb?:number;ram_used?:number;ram_total?:number;gpus?:NativeHardwareGpu[]}
export interface NativeMcpServerMetrics {name:string;state?:string;status?:string;transport?:string;info?:{name?:string;version?:string};error?:string;tools?:{name:string;description?:string}[]}
export interface NativeRequestMetrics {id?:string|number;time:number;error?:string|null;finish_reason?:string|null;finish?:string|null;prompt_tokens?:number;output_tokens?:number;reused?:number;hit_rate?:number|null;pcie_share?:number|null;duration_s?:number;decode_tok_s?:number;prompt_ms?:number;cache_hints?:{marks?:number;by_block?:Record<string,number>;last_marked_message?:number|null;at_last_message?:boolean;ttl?:string[]}|null}
export interface NativeConversationCacheMetrics {enabled?:boolean;parked?:unknown;slots?:unknown;bytes?:unknown;budget_mib?:number;parks?:unknown;restores?:unknown;evictions?:unknown;last_event?:unknown;last_at?:unknown;last_tokens?:unknown;requests?:unknown;requests_reused?:unknown;last_prompt?:unknown;last_reused?:unknown}
export interface NativeHistoryMetrics {tok_s?: (number|null)[];prefill_tok_s_mean?: (number|null)[];[key:string]: unknown}
export interface NativeMetrics {time?:number;live?:NativeLiveMetrics;engine?:NativeEngineMetrics;hardware?:NativeHardwareMetrics;requests?:NativeRequestMetrics[];history?:NativeHistoryMetrics;conversation_cache?:NativeConversationCacheMetrics;mcp?:{servers?:NativeMcpServerMetrics[];tools?:number};totals?:Record<string,unknown>}
export interface NativeJob {id:string;kind:string;guided?:boolean;model?:string;family?:string;state:'running'|'done'|'error'|'cancelled';startedAt:string;summary:string;/** The same summary as the parts it was built from, when the host joined more than one sentence: the app translates each part and joins them again. */summaryParts?:string[];error:string|null;details?:string;result:NativeJobResult|null;progress?:NativeJobProgress|null;/** An engine update beside a loaded model: which step it is on and the models it concerns (the app words these itself). */step?:'getting-ready'|'stopping'|'stopped';models?:string[]}
/** A job's summary in the app's language: when the host sent it in parts (two sentences joined by a space), each part is translated before they are joined again, so each one matches a catalogue entry. */
export function jobSummary(job?:Pick<NativeJob,'summary'|'summaryParts'>|null):string{const parts=job?.summaryParts;if(parts?.length)return parts.map(part=>tr(part)).join(' ');return job?.summary?tr(job.summary):'';}
export interface NativeInstance {id:string;apiModelId:string;model:string;label:string;aliases?:string[];vision?:boolean;resourceProfile?:'work'|'performance'|null;context?:number;port:number;gpus:number[];status:'loading'|'ready'|'unloading'|'error';phase:string;loadedAt:string;error:string|null;/** Request slots this start runs (native-parallel); absent on an older host. */parallel?:number;/** One short line when the model was loaded without picture reading although it was on (no internet for the picture files, no room on the disk). */picturesNote?:string;metrics:NativeMetrics|null}
export interface NativeState {
  /** The host has not had an answer from Control yet (it is still starting): not "nothing installed". */
  checking?: boolean;
  /** The picture reader (nostroma-vision) is installed with the engine, so models marked for pictures can read them here. */
  /** Nostroma Control's view of the engine for this computer (the app): usable false = none found or recognised; `notice` says why in plain words. */
  engine?:{usable:boolean;notice?:string|null;wrongMake?:boolean;version?:string|null;/** What the last update check found newer (kept on this PC, read without the network): the engine, the app. */updateAvailable?:{engine?:string|null;app?:string|null}|null};
  visionReader?: boolean;/** The installed app (Nostroma Control is bundled): picture files, engines and updates go through it. */packaged?: boolean;available:boolean;repo:string;downloadDirectory?:string;/** Free bytes on the drive that holds the models folder. */downloadFreeBytes?:number|null;downloadTotalBytes?:number|null;version?:string|null;summary:string;error:string|null;catalog:{families:NativeFamily[];contexts:number[];recommendation:{family:string|null;model:string|null;context?:number;why?:string};context_note:string}|null;installed:{models:{model:string;config:string;model_name:string;ready:boolean;/** A DeepSeek model of an earlier Nostroma (Control's models list: no longer run): its one line and Control's refusal. */retired?:{line:string;refusal:string};/** The picture-reading files are on this computer (notes-split-agent8.md, item 8). */visionPrepared?:boolean;/** The picture choice saved was made with a reader present (ui_vision_chosen): an off holds even without the picture files. */visionChosen?:boolean;/** The data folder the model's own run config keeps its pack and draft layer in (not the app's models folder). */runDataFolder?:string;context?:number;kv?:string;images?:string;visionEnabled?:boolean;visionDevice?:string;lowRamMode?:string;resourceProfile?:'work'|'performance';/** Request slots saved with the model, and the reserve the person asked to keep free (MiB); null when they asked for nothing (the page shows the profile's default), absent on an older host. */parallel?:number;reserveMib?:number|null;/** The Drafting choice saved with the model: auto | mtp | dflash2 | off. */drafting?:string;/** The context was picked by a person (a marker saved with the model); a saved 32K without it is the old default. */contextChosen?:boolean;dataFolder?:string;diskGb?:number;diskBytes?:number;/** Files this model shares with another (the picture reader, the draft layer): counted once, in `usage`. */sharedBytes?:number;/** What Delete frees: files in Nostroma's own folders that no other model uses. */removableGb?:number;missing_files?:string[]}[];/** What all models take on disk, from their real files, shared files counted once. */usage?:{total_bytes:number;total_gb:number;shared_bytes:number;shared_gb:number;models:Record<string,{bytes:number;gb:number}>}|null;data_folder:string;engine:{version:string|null}}|null;hardware:{ram_gb:number;engine_vendor?:string;gpus:{index:number;name:string;vram_gb:number;usable:boolean;/** SMs x clock: only the order between cards matters (nostroma_control/gpu_roles.py). */speed?:number;vendor?:string;uma?:boolean;/** a unified-memory chip's BIOS carve-out (setup.py amd_apply_uma) */dedicated_gb?:number;integrated?:boolean;unified_gb?:number;problem?:string|null}[]}|null;fields:NativeField[];instances:NativeInstance[];defaultId:string|null;/** Models an engine update stopped, to offer starting them again with the same settings (updated: false = the update did not finish, the old engine is unchanged). */stoppedForUpdate?:{updated:boolean;at:string;models:{id:string;label:string}[]}|null;jobs:NativeJob[];capabilities:{/** The engine serves DFlash2 (Control says): the Drafting choice then offers it. */dflash2?:boolean;/** Control's word that DFlash2 uses the converted pack (the selector as Q4_0 rows, 175 MiB less graphics memory): the fit says 0.72 GB instead of 0.89 */dflash2Selq4?:boolean;/** Control's plan: the all-cards split engine takes an Auto start on this computer (it runs the MTP, so Auto is the MTP, not DFlash2) */dflash2Split?:boolean;/** What was measured on this kind of card, in Control's words (null until Control answers). */dflash2Support?:{level:'tested'|'slower'|'untested';line:string}|null;responses?:boolean;updates:boolean;rollback:boolean;calibration:boolean;componentUpdates?:boolean}}
let state:NativeState|null=null;
const listeners=new Set<()=>void>();
/** True once the first read of the native state has ended, whatever its answer: until then the Models page must not pick a model of its own (#3740). */
let settled=false;
export const nativeSettled=()=>settled;
export function subscribeNative(fn:()=>void){listeners.add(fn);return()=>{listeners.delete(fn);};}
function put(value:NativeState){if(state&&JSON.stringify(state)===JSON.stringify(value))return;state=value;listeners.forEach(fn=>fn());}
/** The host pushes its whole native state (jobs included) at every progress step: the page shows it at once, without waiting for the next poll. */
export function applyNativeEvent(value:unknown){if(value&&typeof value==='object'&&'available' in value&&'jobs' in value)put(value as NativeState);}
const READ_LIMIT_MS=60000;
function read(force:boolean):Promise<void>{
 const request=api.get<NativeState>(`/api/native${force?'?refresh=1':''}`);
 // A read that never answers must not freeze the page: after the limit the next poll starts a fresh one.
 let stop:ReturnType<typeof setTimeout>|undefined;
 const limit=new Promise<never>((_,reject)=>{stop=setTimeout(()=>reject(new Error('The host did not answer in time.')),READ_LIMIT_MS);});
 return Promise.race([request,limit]).then(put).catch(error=>{if(state){state={...state,error:error.message,instances:state.instances.map(i=>({...i,metrics:null,phase:'unavailable'}))};listeners.forEach(fn=>fn());}}).finally(()=>{clearTimeout(stop);if(!settled){settled=true;listeners.forEach(fn=>fn());}});
}
/* Two kinds of read that never wait for each other: the light poll (the host answers at once with the jobs it holds) and the forced read after an action (the host
   re-reads the installation, which can take many seconds while a download is writing). A slow forced read used to hold every later poll, so a running download looked stuck. */
let light:Promise<void>|null=null,forced:Promise<void>|null=null,again=false;
/** A forced refresh (after an action) never joins a read that began before the action: that read cannot know about the new job. It waits for it, then reads again. */
export function refreshNative(force=false):Promise<void>{
 if(!force){if(light)return light;light=read(false).finally(()=>{light=null;});return light;}
 if(forced){if(again)return forced;again=true;return forced.then(()=>{again=false;return refreshNative(true);});}
 forced=read(true).finally(()=>{forced=null;});return forced;
}
const POLL_MS=2500,RUNNING_POLL_MS=1000;
let users=0,timeout:ReturnType<typeof setTimeout>|null=null,watching=false;
const hidden=()=>typeof document!=='undefined'&&document.visibilityState==='hidden';
/** How long until the next poll: quicker while a download or load is running, none while the window is hidden (it reads again the moment it is shown). */
export const nativePollDelay=(value:NativeState|null,isHidden=false):number|null=>isHidden?null:value?.jobs?.some(j=>j.state==='running')?RUNNING_POLL_MS:POLL_MS;
function schedule(){
 if(timeout){clearTimeout(timeout);timeout=null;}
 if(!users)return;
 const wait=nativePollDelay(state,hidden());
 if(wait===null)return;
 timeout=setTimeout(()=>{timeout=null;void refreshNative().finally(schedule);},wait);
}
const shown=()=>{if(!hidden()&&users){void refreshNative();schedule();}};
export function useNative(){
 const value=useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn);},()=>state);
 useEffect(()=>{
  users++;void refreshNative().finally(schedule);
  if(!watching&&typeof document!=='undefined'){watching=true;document.addEventListener('visibilitychange',shown);window.addEventListener('focus',shown);}
  return()=>{users--;if(!users){if(timeout){clearTimeout(timeout);timeout=null;}if(watching&&typeof document!=='undefined'){watching=false;document.removeEventListener('visibilitychange',shown);window.removeEventListener('focus',shown);}}};
 },[]);
 // a new job (or its end) changes how fast the next poll should come
 const running=value?.jobs?.some(j=>j.state==='running')??false;
 useEffect(()=>{schedule();},[running]);
 return value;
}
export const nativeState=()=>state;
/** QAGUI 0213: the engine answered but Control's list of installed models has not arrived yet (the first seconds after a start): a downloaded model must not be offered as a download. */
export const installedListPending=(value:Pick<NativeState,'available'|'installed'|'error'|'checking'>|null|undefined):boolean=>!!value&&(value.checking===true||value.available===true&&!value.installed&&!value.error);
/** Connection-list projection only; memory reservations are not inferred. */
export function nativeRouting(native:NativeState|null,hardware:Hardware|null):RuntimeModels|null{
 if(!native?.instances.length)return null;
 return {revision:Date.now(),mode:'real',capabilities:{multipleModels:true,deviceAssignment:true},defaultId:native.defaultId,instances:native.instances.filter(i=>i.status==='ready').map(i=>({id:i.id,apiModelId:i.apiModelId,variantId:i.model,family:i.label,name:i.model,quant:i.model,loadedAt:i.loadedAt,status:'ready',phase:i.phase as RuntimeModels['instances'][number]['phase'],active:i.metrics?.live?.running??0,queued:i.metrics?.live?.queued??0,prompt:{done:0,total:0,pct:0},outputTps:i.metrics?.live?.tok_s??0,promptTps:i.metrics?.live?.prefill_tok_s_mean??0,context:{usedTokens:0,maxTokens:i.metrics?.engine?.max_context??i.context??0,pct:0},gpuIds:/* Automatic placement names no card in the config: the cards the engine reports (or the only card) are the ones it runs on. */(i.gpus.length?i.gpus:(i.metrics?.hardware?.gpus??[]).map((g:{index:number})=>g.index).filter((n:unknown)=>typeof n==='number')).map((index:number)=>{const g=hardware?.gpus.find(g=>g.index===index);return g?.id??`${g?.vendor??'native'}:${index}`;}),memory:{context:i.metrics?.engine?.max_context??i.context??0,ramGb:0,gpuGb:0,spillGb:0,reserveGb:0,totalGb:0,devices:[]}})),memory:{ramGb:0,budgetGb:0,reserveGb:0,totalGb:0,fits:true,devices:[]}};
}
export async function nativeAction<T=unknown>(path:string,body:unknown={}){const result=await api.post<T>(`/api/native/${path}`,body);
 // A started operation is a job: show it at once instead of waiting for the next read (the owner saw download progress only after switching tabs).
 const job=result as unknown as NativeJob|undefined;
 if(state&&job&&typeof job.id==='string'&&path==='operations'&&!state.jobs.some(j=>j.id===job.id)){state={...state,jobs:[...state.jobs,job]};listeners.forEach(fn=>fn());}
 await refreshNative(true);return result;}

export {nativeVersionLabel} from './native-catalog';
