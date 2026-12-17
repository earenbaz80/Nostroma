import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
const root=resolve(import.meta.dirname,'..');
const repo=resolve(root,'..','..');
/* The app and the standalone server page (serve/web) share Nostroma's own components.css. They are the same file: change both together. */
test('serve/web/components.css is byte-identical to the shared Nostroma layer components.css',()=>{
 const app=readFileSync(resolve(root,'src/styles/nostroma/components.css'));
 const web=readFileSync(resolve(repo,'serve/web/components.css'));
 assert.ok(app.equals(web),'src/styles/nostroma/components.css and serve/web/components.css differ; edit both with the same change');
});
/* The shared layer is Nostroma's own: no legacy kit folder or external sync, and the app loads its two sheets. */
test('the shared styles live in the Nostroma layer, not a legacy kit folder',()=>{
 assert.ok(existsSync(resolve(root,'src/styles/nostroma/tokens.css')),'src/styles/nostroma/tokens.css exists');
 assert.ok(existsSync(resolve(root,'src/styles/nostroma/components.css')),'src/styles/nostroma/components.css exists');
 assert.ok(!existsSync(resolve(root,'src/styles/kit')),'src/styles/kit is gone; the shared styles live in src/styles/nostroma');
 const sheets=readFileSync(resolve(root,'src/styles/sheets.ts'),'utf8');
 assert.match(sheets,/import '\.\/nostroma\/tokens\.css';/);
 assert.match(sheets,/import '\.\/nostroma\/components\.css';/);
});
/* A package.json script that runs a file under scripts/ must point at a file that exists (the shared layer is owned here, so there is no sync:kit). */
test('every npm script that runs a scripts/ file points at a file that exists',()=>{
 const scripts=JSON.parse(readFileSync(resolve(root,'package.json'),'utf8')).scripts;
 for(const [name,command] of Object.entries(scripts)){
      for(const m of command.matchAll(/\bnode\s+(scripts\/[\w./-]+)/g))assert.ok(existsSync(resolve(root,m[1])),`npm run ${name} runs ${m[1]}, which does not exist`);
 }
});
/* The page owns its palette (amber, square corners) but not its vocabulary: a token it writes and no sheet defines
   is dropped by the browser in silence, which is how --ns-ink-2 sat unused for a while. runtime setProperty counts too. */
const web=resolve(repo,'serve/web');
const staged=resolve(repo,'apps/desktop/src-tauri/resources/control/serve/web');
const tokenNames=file=>new Set([...readFileSync(file,'utf8').matchAll(/(--ns-[a-z0-9-]+)\s*:/g)].map(m=>m[1]));
test('every var(--ns-*) in serve/web is defined by serve/web/tokens.css',()=>{
 const defined=tokenNames(resolve(web,'tokens.css'));
 const files=readdirSync(web,{recursive:true}).map(String).filter(name=>/\.(css|js|html)$/.test(name));
 assert.ok(files.length>0,'no stylesheet or script found under serve/web');
 for(const name of files){
  const text=readFileSync(resolve(web,name),'utf8');
  for(const m of text.matchAll(/var\(\s*(--ns-[a-z0-9-]+)/g))
   assert.ok(defined.has(m[1]),`serve/web/${name} uses var(${m[1]}), which serve/web/tokens.css does not define`);
  for(const m of text.matchAll(/setProperty\(\s*['"`](--ns-[a-z0-9-]+)/g))defined.add(m[1]);
 }
});
/* The other direction: a token that exists only in the page would break as soon as that sheet is reused in the app. */
test('the page defines no token the Nostroma layer lacks',()=>{
 const layer=tokenNames(resolve(root,'src/styles/nostroma/tokens.css'));
 for(const name of tokenNames(resolve(web,'tokens.css')))
  assert.ok(layer.has(name),`${name} exists only in serve/web/tokens.css; the Nostroma layer has to define it too`);
});
/* The installer carries a copy of the page, written by apps/desktop/scripts/stage-control.py. A stale copy ships an
   old page and nothing notices: the staged CSS lagged the repainted one here until it was compared by hand. */
test('the staged Control page is the source, when it is staged',{skip:!existsSync(staged)&&'resources/control is not staged'},()=>{
 for(const file of ['tokens.css','app.css','components.css'])
  assert.ok(readFileSync(resolve(web,file)).equals(readFileSync(resolve(staged,file))),`resources/control/serve/web/${file} is stale; run python apps/desktop/scripts/stage-control.py`);
});
