// The Profiles panel: how a profile is chosen from the list.
//
// Two failures lived here before and both were invisible to the host's own tests:
// a profile with no password drew no button at all, so it could not be chosen, and
// asking for a protected profile's password put two "Start as this one" buttons on
// screen. The panel is rendered for real, with the host's answers stubbed, and the
// clicks are the ones a person makes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');

/* The panel is mounted in jsdom: React's event plugins reach for these by bare name,
   and in a Node process they only live on the jsdom window. */
const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
const w = dom.window;
const installed = ['Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'Event', 'UIEvent', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'getComputedStyle'];
for (const name of installed) globalThis[name] = w[name];
globalThis.window = w;
globalThis.document = w.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/* act() opens a MessageChannel for every call and the open ports keep the process
   alive, so every port this file opened is closed when the tests are done. */
const openPorts = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends RealChannel {
  constructor(...args) { super(...args); openPorts.push(this.port1, this.port2); }
};
test.after(() => {
  for (const port of openPorts) { try { port.close(); } catch { /* already closed */ } }
  w.close();
});

/* Only the panel is drawn: the chrome around it (icons, brand, the dialog frame)
   adds nothing the test is about, so those imports are stubbed. */
const stubs = new Map([
  ['./ui', `import React from 'react';
export const Icon = () => null;
export const Dialog = ({ children }) => React.createElement('div', null, children);
export const Btn = ({ children, type = 'button', disabled, onClick, ...rest }) =>
  React.createElement('button', { type, disabled, onClick, ...rest }, children);`],
  ['./Brand', 'export const Brand = () => null;'],
]);
const entry = [
  "import React from 'react';",
  "import { act } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { ProfilesPanel } from './src/components/Profiles.tsx';",
  "export const element = props => React.createElement(ProfilesPanel, props);",
  "export const mount = el => createRoot(el);",
  "export const flush = act;",
  "export { setTranslationLanguage } from './src/lib/i18n';",
  "export { knownTranslation } from './src/lib/i18n';"
].join('\n');
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /.*/ }, args => stubs.has(args.path) ? { path: args.path, namespace: 'test-stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, args => ({ contents: stubs.get(args.path), resolveDir: root }));
  } }],
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-profiles-panel-'));
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = folder => { try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
test.after(() => removeScratch(dir));
const file = join(dir, 'panel.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { element, mount, flush, setTranslationLanguage, knownTranslation } = createRequire(import.meta.url)(file);

/* The host's three answers, and the bodies the panel sends back. */
const ANA = { id: 'ana-id', name: 'Ana', protected: false, active: false };
const BETO = { id: 'beto-id', name: 'Beto', protected: true, active: false };
/* Profiles added while the panel is closed, the way another window or a hand edit of profiles.json adds them. */
let addedElsewhere = [];
/* A name the host refuses, when a test sets it. */
let refusedRename = null;
/* `active` is the profile the next start uses; `running` is the one this host opened as, which no test restarts. */
const folder = active => {
  const everyone = [{ id: 'default', name: 'Default', protected: false }, ANA, BETO, ...addedElsewhere];
  return {
    id: active, running: 'default', name: everyone.find(p => p.id === active)?.name ?? 'Default',
    protected: active === 'beto-id', locked: active === 'beto-id',
    profiles: everyone.map(p => ({ ...p, active: p.id === active })),
  };
};
/* The state the host answers with before anything is clicked: a profile chosen elsewhere for the next start, while
   this host still opened as the default one. */
let openingActive = 'default';
/* A restart whose request never reaches the host: the browser's fetch throws, as it does when the host is gone. */
let restartUnreachable = false;
const sent = [];
const answer = body => ({ ok: true, status: 200, statusText: 'OK', text: async () => JSON.stringify(body) });
globalThis.fetch = async (url, init = {}) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, '');
  const body = init.body ? JSON.parse(init.body) : {};
  sent.push({ path, body });
  if (path === '/api/app/restart' && restartUnreachable) throw new TypeError('Failed to fetch');
  if (path === '/api/app/mode') return answer({ mode: 'browser', reason: null, canQuit: true, appUpdate: 'unavailable', restart: true });
  if (path === '/api/profile') return answer(folder(openingActive));
  if (path === '/api/profile/choose') return answer({ ok: true, next: true, ...folder(body.id) });
  if (path === '/api/profile/rename' && refusedRename) {
    return { ok: false, status: 400, statusText: 'Bad Request', text: async () => JSON.stringify({ error: refusedRename }) };
  }
  if (path === '/api/profile/rename') {
    const everyone = folder('default');
    everyone.profiles = everyone.profiles.map(p => p.id === body.id ? { ...p, name: body.name } : p);
    return answer({ ok: true, profile: everyone.profiles.find(p => p.id === body.id), ...everyone });
  }
  if (path === '/api/profile/delete') {
    const everyone = folder('default');
    everyone.profiles = everyone.profiles.filter(p => p.id !== body.id);
    return answer({ ok: true, ...everyone });
  }
  if (path === '/api/profile/password') return answer({ ok: true, profile: { ...ANA }, ...folder('default') });
  return answer({});
};

const rows = () => [...globalThis.document.querySelectorAll('li')];
const rowOf = name => rows().find(li => (li.querySelector('.strong')?.textContent ?? '').trim() === name);
const buttonsIn = row => [...row.querySelectorAll('button')];
const label = button => button.textContent.trim();
const note = () => globalThis.document.querySelector('[role="status"]')?.textContent?.trim() ?? '';
const alert = () => globalThis.document.querySelector('[role="alert"]')?.textContent?.trim() ?? '';

/** Renders the panel and lets the host's answer arrive; `render` draws it again with other props. */
async function open(props = { open: true }) {
  sent.length = 0;
  const host = globalThis.document.getElementById('root');
  host.innerHTML = '';
  const rootNode = mount(host);
  const render = async (next) => {
    await flush(async () => { rootNode.render(element(next)); });
    await flush(async () => { await new Promise(r => setTimeout(r, 0)); });
  };
  await render(props);
  return {
    render,
    text: () => host.textContent,
    close: () => flush(async () => { rootNode.unmount(); }),
  };
}
const profileReads = () => sent.filter(call => call.path === '/api/profile').length;

test('a profile without a password offers a button, and one click switches to it', async () => {
  addedElsewhere = [];
  const panel = await open();
  try {
    const ana = rowOf('Ana');
    assert.ok(ana, 'Ana is in the list');
    const offered = buttonsIn(ana).map(label);
    assert.deepEqual(offered, ['Edit', 'Use'], 'a profile with no password can be edited or chosen');
    assert.deepEqual(buttonsIn(rowOf('Default')).map(label), ['Edit'], 'the profile working now offers its edit, not a choice');
    assert.deepEqual(buttonsIn(rowOf('Beto')).map(label), ['Edit', 'Use'], 'a protected profile offers the same buttons');

    await flush(async () => { buttonsIn(ana).find(button => label(button) === 'Use').click(); await new Promise(r => setTimeout(r, 0)); });

    const choose = sent.find(call => call.path === '/api/profile/choose');
    assert.ok(choose, 'choosing a profile reaches the host');
    assert.deepEqual(choose.body, { id: ANA.id, password: '' }, 'a profile with no password is chosen without one');
    assert.match(note(), /^Nostroma will start as Ana\./, 'the panel says who it starts as');
    assert.ok([...globalThis.document.querySelectorAll('button')].some(button => label(button) === 'Restart now'),
      'a host that can start again offers it, instead of sending the person to close the app');
    assert.ok(!buttonsIn(rowOf('Ana')).some(button => label(button) === 'Use'), 'the chosen profile is no longer an option to switch to');
    assert.ok(buttonsIn(rowOf('Ana')).some(button => label(button) === 'Restart now'), 'and the restart is offered beside it');
    assert.equal(rowOf('Default').querySelector('[role="status"]'), null, 'no answer is left beside a profile it does not concern');
    assert.match(rowOf('Default').textContent, /Working now/, 'the chip stays on the profile this run opened as');
    assert.doesNotMatch(rowOf('Ana').textContent, /Working now/,
      'the chosen profile is not working yet: the host starts again before its folder is the one in use');
  } finally {
    await panel.close();
  }
});

test('a protected profile asks for its password, with one button to start', async () => {
  addedElsewhere = [];
  const panel = await open();
  try {
    const beto = rowOf('Beto');
    await flush(async () => { buttonsIn(beto).find(button => label(button) === 'Use').click(); await new Promise(r => setTimeout(r, 0)); });

    const field = beto.querySelector('input[type="password"]');
    assert.ok(field, 'the row asks for the password');
    const starts = buttonsIn(beto).filter(button => label(button) === 'Start as this one');
    assert.equal(starts.length, 1, 'one button starts the profile, not two');
    assert.equal(starts[0].type, 'submit', 'the button belongs to the form');
    assert.ok(starts[0].disabled, 'it waits for a password');
    assert.deepEqual(buttonsIn(beto).map(label), ['Start as this one', 'Cancel']);
    assert.equal(sent.filter(call => call.path === '/api/profile/choose').length, 0, 'nothing is sent before the password');

    const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set;
    await flush(async () => {
      setter.call(field, 'secreto1');
      field.dispatchEvent(new w.Event('input', { bubbles: true }));
    });
    assert.equal(buttonsIn(beto).filter(button => label(button) === 'Start as this one')[0].disabled, false);

    await flush(async () => {
      beto.querySelector('form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });

    const choose = sent.find(call => call.path === '/api/profile/choose');
    assert.ok(choose, 'the password reaches the host with the choice');
    assert.deepEqual(choose.body, { id: BETO.id, password: 'secreto1' });
    assert.match(note(), /Beto/);
  } finally {
    await panel.close();
  }
});

test('a password typed for one profile is not sent for another', async () => {
  addedElsewhere = [];
  const panel = await open();
  try {
    /* Beto asks for its password and gets one. */
    const beto = rowOf('Beto');
    await flush(async () => { buttonsIn(beto).find(button => label(button) === 'Use').click(); await new Promise(r => setTimeout(r, 0)); });
    const field = beto.querySelector('input[type="password"]');
    const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set;
    await flush(async () => {
      setter.call(field, 'secreto1');
      field.dispatchEvent(new w.Event('input', { bubbles: true }));
    });

    /* Choosing the open profile now must not carry the password typed for Beto. */
    await flush(async () => { buttonsIn(rowOf('Ana')).find(button => label(button) === 'Use').click(); await new Promise(r => setTimeout(r, 0)); });

    const choose = sent.find(call => call.path === '/api/profile/choose');
    assert.deepEqual(choose.body, { id: ANA.id, password: '' }, 'the open profile is chosen with no password');
    assert.equal(rowOf('Beto').querySelector('input[type="password"]'), null, 'the other profile stops asking');
  } finally {
    await panel.close();
  }
});

test('every opening reads the host again, so a profile added elsewhere shows up', async () => {
  addedElsewhere = [];
  const panel = await open({ open: true });
  try {
    assert.equal(profileReads(), 1, 'opening the panel reads the list once');
    assert.equal(rowOf('Carla'), undefined, 'a profile that does not exist yet is not on screen');

    await panel.render({ open: false });
    assert.equal(profileReads(), 1, 'a closed panel asks the host for nothing');

    /* Another window, or a hand edit of profiles.json, adds a profile meanwhile. */
    addedElsewhere = [{ id: 'carla-id', name: 'Carla', protected: false }];
    await panel.render({ open: true });

    assert.equal(profileReads(), 2, 'opening it again reads the list again');
    assert.ok(rowOf('Carla'), 'the profile added while it was closed is on screen');
    assert.deepEqual(buttonsIn(rowOf('Carla')).map(label), ['Edit', 'Use'], 'and it can be chosen like any other');
  } finally {
    await panel.close();
  }
});

test('editing a profile renames it, changes its password and deletes it after asking', async () => {
  addedElsewhere = [];
  const panel = await open();
  try {
    const ana = rowOf('Ana');
    const edit = buttonsIn(ana).find(button => button.getAttribute('aria-label') === 'Edit Ana');
    assert.ok(edit, 'the row offers an edit');
    await flush(async () => { edit.click(); await new Promise(r => setTimeout(r, 0)); });

    const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set;
    const nameField = ana.querySelectorAll('input')[0];
    await flush(async () => {
      setter.call(nameField, 'Ana María');
      nameField.dispatchEvent(new w.Event('input', { bubbles: true }));
    });
    await flush(async () => {
      ana.querySelector('form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const rename = sent.find(call => call.path === '/api/profile/rename');
    assert.deepEqual(rename.body, { id: ANA.id, name: 'Ana María' }, 'the new name reaches the host');
    assert.match(note(), /^Ana María was renamed\./);

    await flush(async () => {
      [...ana.querySelectorAll('button')].find(button => label(button) === 'Delete this profile').click();
      await new Promise(r => setTimeout(r, 0));
    });
    assert.match(ana.textContent, /Delete Ana María and its folder\?/, 'the delete asks first');
    assert.equal(sent.filter(call => call.path === '/api/profile/delete').length, 0, 'nothing is deleted before the second click');

    await flush(async () => {
      [...ana.querySelectorAll('button')].find(button => label(button) === 'Delete').click();
      await new Promise(r => setTimeout(r, 0));
    });
    assert.deepEqual(sent.find(call => call.path === '/api/profile/delete').body, { id: ANA.id }, 'the second click deletes it');
    assert.equal(rowOf('Ana María'), undefined, 'the deleted profile leaves the list');
  } finally {
    await panel.close();
  }
});

test("another person's password asks for the one it has, and both travel together", async () => {
  addedElsewhere = [];
  const panel = await open();
  try {
    const beto = rowOf('Beto');
    const edit = buttonsIn(beto).find(button => button.getAttribute('aria-label') === 'Edit Beto');
    assert.ok(edit, 'a protected profile can be edited too');
    await flush(async () => { edit.click(); await new Promise(r => setTimeout(r, 0)); });

    /* The form holds two things in order: the name first, then the password. */
    const passwords = beto.querySelectorAll('form')[1];
    const fields = [...passwords.querySelectorAll('input')];
    const current = fields.find(input => input.getAttribute('aria-label') === 'Current password');
    const wanted = fields.find(input => input.getAttribute('aria-label') === 'Password');
    assert.ok(current, "another person's profile asks for the password it already has");
    assert.ok(wanted, 'and for the new one');

    const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set;
    const type = (input, text) => flush(async () => {
      setter.call(input, text);
      input.dispatchEvent(new w.Event('input', { bubbles: true }));
    });
    const save = () => flush(async () => {
      passwords.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const lastPasswordCall = () => sent.filter(call => call.path === '/api/profile/password').at(-1);

    await type(current, 'secreto1');
    await type(wanted, 'otra cosa');
    await save();
    assert.deepEqual(lastPasswordCall().body, { id: BETO.id, password: 'otra cosa', current: 'secreto1' },
      'the password it has goes with the new one');
    assert.match(note(), /^The password was changed\./);

    /* A save clears both fields, so an empty new one is the way to remove the lock. */
    await type(current, 'otra cosa');
    await save();
    assert.deepEqual(lastPasswordCall().body, { id: BETO.id, password: '', current: 'otra cosa' },
      'an empty field is sent as an empty password, not left out');
    assert.match(note(), /^The password was removed\./);
  } finally {
    await panel.close();
  }
});

test('a profile chosen for the next start still asks for its password, since this run opened as another', async () => {
  addedElsewhere = [];
  openingActive = BETO.id;
  const panel = await open();
  try {
    assert.match(rowOf('Default').textContent, /Working now/, 'the default profile is the one this run opened as');
    assert.doesNotMatch(rowOf('Beto').textContent, /Working now/, 'the chosen one is not working yet');

    const beto = rowOf('Beto');
    const edit = buttonsIn(beto).find(button => button.getAttribute('aria-label') === 'Edit Beto');
    await flush(async () => { edit.click(); await new Promise(r => setTimeout(r, 0)); });

    /* The form holds two things in order: the name first, then the password. */
    const passwords = beto.querySelectorAll('form')[1];
    const fields = [...passwords.querySelectorAll('input')];
    const current = fields.find(input => input.getAttribute('aria-label') === 'Current password');
    const wanted = fields.find(input => input.getAttribute('aria-label') === 'Password');
    assert.ok(current, "a profile chosen for the next start still asks for the password it already has");
    assert.ok(wanted, 'and for the new one');

    const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set;
    const type = (input, text) => flush(async () => {
      setter.call(input, text);
      input.dispatchEvent(new w.Event('input', { bubbles: true }));
    });
    await type(current, 'secreto1');
    await type(wanted, 'otra cosa');
    await flush(async () => {
      passwords.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });
    const sentPassword = sent.filter(call => call.path === '/api/profile/password').at(-1);
    assert.deepEqual(sentPassword.body, { id: BETO.id, password: 'otra cosa', current: 'secreto1' },
      'the password it has goes with the new one, as the host asks');
  } finally {
    await panel.close();
    openingActive = 'default';
  }
});

test("a restart that never reaches the host answers with the panel's own sentence", async () => {
  addedElsewhere = [];
  restartUnreachable = true;
  const panel = await open();
  try {
    await flush(async () => { buttonsIn(rowOf('Ana')).find(button => label(button) === 'Use').click(); await new Promise(r => setTimeout(r, 0)); });
    const restart = [...globalThis.document.querySelectorAll('button')].find(button => label(button) === 'Restart now');
    assert.ok(restart, 'a host that can start again offers the restart');
    await flush(async () => { restart.click(); await new Promise(r => setTimeout(r, 0)); });

    const said = alert();
    assert.doesNotMatch(said, /Failed to fetch/, "the browser's own words are not shown");
    assert.equal(said, 'The restart did not reach the host. Close Nostroma and open it again.',
      'the panel says what happened and what to do');

    await setTranslationLanguage('es');
    assert.equal(knownTranslation('The restart did not reach the host. Close Nostroma and open it again.'),
      'El reinicio no llegó al host. Cierra Nostroma y ábrelo de nuevo.', 'and the sentence is in the catalogue');
  } finally {
    await panel.close();
    restartUnreachable = false;
    await setTranslationLanguage('en');
  }
});

test("the host's words reach a reader in their own language", async () => {
  addedElsewhere = [];
  refusedRename = 'Another profile already has that name.';
  await setTranslationLanguage('es');
  const panel = await open();
  try {
    const ana = rowOf('Ana');
    const edit = buttonsIn(ana).find(button => (button.getAttribute('aria-label') ?? '').startsWith('Editar'));
    assert.ok(edit, 'the row offers its edit in Spanish too');
    await flush(async () => { edit.click(); await new Promise(r => setTimeout(r, 0)); });

    const field = ana.querySelector('form input.st-input');
    const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set;
    await flush(async () => {
      setter.call(field, 'Beto');
      field.dispatchEvent(new w.Event('input', { bubbles: true }));
    });
    await flush(async () => {
      ana.querySelector('form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 0));
    });

    assert.equal(alert(), 'Otro perfil ya tiene ese nombre.', "the host's English line is read in the panel's language");
  } finally {
    await panel.close();
    refusedRename = null;
    await setTranslationLanguage('en');
  }
});

test("every line the host sends to this panel has a catalogue line", async () => {
  /* The sentences the profiles routes and the gate can put in front of a reader (server/profiles.mjs,
     server/index.mjs), with the numbers the host fills in. A new one without its line fails here. */
  const said = [
    'That password does not open this profile.',
    'Another profile already has that name.',
    'Give the profile a name.',
    'Keep the name under 40 characters.',
    'Use at least 6 characters, or leave the password empty.',
    'That profile is not in this install.',
    'The default profile stays.',
    'Choose another profile before deleting this one.',
    'Close Nostroma and open it as another profile before deleting this one.',
    'That profile has no folder of its own to delete.',
    'Close and open Nostroma to start as that profile.',
    'Too many wrong passwords. Try again in 30 seconds.',
    'Too many wrong passwords. Try again in 30 minutes.',
  ];
  await setTranslationLanguage('es');
  try {
    for (const line of said) {
      const read = knownTranslation(line);
      assert.ok(read && read !== line, 'a Spanish line for ' + JSON.stringify(line));
    }
    assert.equal(knownTranslation('That password does not open this profile.'), 'Esa contraseña no abre este perfil.');
  } finally {
    await setTranslationLanguage('en');
  }
});
