#!/usr/bin/env node
/** Enumerate test files explicitly so npm test works without shell glob expansion. */
import {readdirSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
const root=resolve(import.meta.dirname,'..');
const files=readdirSync(resolve(root,'tests')).filter(name=>name.endsWith('.test.mjs')).sort().map(name=>resolve(root,'tests',name));
/* Every test file runs against scratch copies of the per-user places the host writes to (the owner's real profile is never touched). */
import {mkdtempSync, rmSync} from 'node:fs';
import {availableParallelism, tmpdir} from 'node:os';
import {join} from 'node:path';
import { envVar } from '../server/env-compat.mjs';
const scratch=mkdtempSync(join(tmpdir(),'nostroma-host-suite-profile-'));
const env={...process.env,NOSTROMA_SETTINGS_FILE:join(scratch,'app-settings.json'),NOSTROMA_COMPONENTS_DIR:join(scratch,'components'),LOCALAPPDATA:join(scratch,'Local'),APPDATA:join(scratch,'Roaming'),XDG_DATA_HOME:join(scratch,'xdg-data'),XDG_STATE_HOME:join(scratch,'xdg-state'),XDG_CONFIG_HOME:join(scratch,'xdg-config')};
/* Run from PowerShell 7 (GitHub's Windows runners), PSModulePath names PowerShell 7's module folders first and a Windows PowerShell 5.1 child
   that a test starts cannot load Get-Acl / Get-FileHash from them: keep only the folders that are not PowerShell 7's. */
if(process.platform==='win32'&&env.PSModulePath){const ps7=p=>{const l=p.toLowerCase().replace(/\//g,'\\');return l.includes('\\powershell\\')&&!l.includes('\\windowspowershell\\');};env.PSModulePath=env.PSModulePath.split(';').filter(p=>p&&!ps7(p)).join(';');}
/* A test that never finishes fails after NOSTROMA_TEST_TIMEOUT_MS (default 5 minutes) instead of holding the whole run for ever; extra arguments (a reporter, --test-name-pattern) go to node --test. The Harness tests run real child processes, and a loaded computer can push one test past two minutes. */
const timeout=Number(envVar('TEST_TIMEOUT_MS'))||300000;
/* Node defaults to one worker per core minus one. On a 16-thread computer that is 15 workers, and many host tests start their own host at the same time; even 4 workers can push host starts past the tests' readiness waits. Cap the default at 2 workers; an explicit --test-concurrency still wins. */
const forwarded=process.argv.slice(2);
const concurrency=Math.max(1,Math.min(2,availableParallelism()-1));
const concurrencyArgs=forwarded.some(arg=>arg==='--test-concurrency'||arg.startsWith('--test-concurrency='))?[]:[`--test-concurrency=${concurrency}`];
const child=spawn(process.execPath,['--test',`--test-timeout=${timeout}`,...concurrencyArgs,...forwarded,...files],{cwd:root,stdio:'inherit',env});
child.on('error',error=>{console.error(error.message);process.exitCode=1;});
child.on('exit',(code,signal)=>{process.exitCode=code??(signal?1:0);/* The run's own scratch profile goes with the run: a file a host still holds is left to the OS instead of failing the run. */try{rmSync(scratch,{recursive:true,force:true,maxRetries:5,retryDelay:100});}catch{/* left to the OS */}});
