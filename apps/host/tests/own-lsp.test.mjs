/**
 * Step 1 of the own-agent roadmap: opt-in editor diagnostics (TypeScript and Python) in the own loop.
 *
 * Tests cover the TypeScript language service query in its read-only Node permission sandbox on a
 * fixture (error before the fix, none after), the Python queries through pyright and pylsp stubs
 * and a real pyright when it is installed (error before the fix, none after; writes and `.env` are
 * blocked), the no-server report, the no-sandbox fail-closed report, the bounded summary, the
 * switch in Settings -> Tools (off by default), the turn that sends the diagnostics to the model
 * after an edit and fixes the type error inside the same turn, a Python edit with no server that
 * keeps the turn going, and the default path with the switch off (no diagnostics, no extra model
 * round). Tests that need a sandbox skip on machines where that sandbox is unavailable.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { createAgentTools } from '../server/agent/tools-settings.mjs';
import {
  findTypeScriptLibrary, formatLspOutput, isLspSource, isPythonSource, LSP_CHARS_LIMIT, LSP_LINE_LIMIT,
  NO_SANDBOX_REASON, NO_SANDBOXED_PYTHON_SERVER_REASON, runLspDiagnostics,
} from '../server/agent/own-lsp.mjs';
import {
  kernelNodeAvailable, kernelSandboxBackend, nativeWindowsRequested, nodePermissionGatesNetwork, prepareReadOnlyNodeSandbox,
} from '../server/agent/own-sandbox.mjs';
import { WIN_APP_CONTAINER, windowsAppContainerBackend } from '../server/agent/own-win-appcontainer.mjs';

const root = resolve(import.meta.dirname, '..');
const tsSandboxAvailable = () => nodePermissionGatesNetwork() || (kernelSandboxBackend().ok && kernelNodeAvailable());
const pySandboxAvailable = () => kernelSandboxBackend().ok && kernelNodeAvailable();
const hostPythonExecutable = () => {
  for (const command of ['python', 'python3', 'py']) {
    const probe = spawnSync(command, ['-c', 'import sys; print(sys.executable)'], {
      encoding: 'utf8', windowsHide: true, timeout: 15_000,
    });
    if (probe.error || probe.status !== 0) continue;
    const executable = String(probe.stdout ?? '').trim().split(/\r?\n/).pop();
    if (executable && existsSync(executable)) return executable;
  }
  return null;
};
const appContainerSkip = t => {
  if (process.platform !== 'win32') {
    t.skip('AppContainer is Windows only');
    return true;
  }
  const backend = windowsAppContainerBackend('win32');
  if (!backend.ok) {
    t.skip(`the native Windows AppContainer sandbox is not available: ${backend.reason}`);
    return true;
  }
  if (!hostPythonExecutable()) {
    t.skip('Python is not installed for the AppContainer Python worker');
    return true;
  }
  return false;
};
const DISABLED_GROUPS = ['jobs', 'fetch', 'search', 'helpers', 'goals', 'questions', 'todo', 'skills', 'present'];
const tempDir = (t, prefix = 'nostroma-own-lsp-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};
const writeFiles = (base, files) => {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(base, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
};
const makeWindowsVenv = (workspace, files) => {
  const python = hostPythonExecutable();
  if (!python) return false;
  const venv = join(workspace, '.venv');
  const made = spawnSync(python, ['-m', 'venv', '--without-pip', venv], {
    encoding: 'utf8', windowsHide: true, timeout: 120_000,
  });
  if (made.error || made.status !== 0) return false;
  const site = join(venv, 'Lib', 'site-packages');
  if (!existsSync(join(venv, 'Scripts', 'python.exe')) || !existsSync(site)) return false;
  writeFiles(site, files);
  return true;
};
const TYPECHECK_PROJECT = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: { allowJs: true, checkJs: true, noEmit: true, strict: true, target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext' },
    include: ['src'],
  }, null, 2),
  'package.json': JSON.stringify({ name: 'lsp-fixture', private: true, type: 'module' }, null, 2),
  'src/value.js': "// @ts-check\n/** @param {number} value @returns {number} */\nexport function double(value) {\n  return value * 2;\n}\n\nexport const answer = double('21');\n",
};
const FIXED_VALUE = "// @ts-check\n/** @param {number} value @returns {number} */\nexport function double(value) {\n  return value * 2;\n}\n\nexport const answer = double(21);\n";
const realPyrightPackage = () => {
  const candidates = [
    process.env.NOSTROMA_TEST_PYRIGHT,
    join(root, 'node_modules', 'pyright'),
    join(resolve(root, '..', '..'), 'node_modules', 'pyright'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    const dir = resolve(candidate);
    if (existsSync(join(dir, 'package.json')) && existsSync(join(dir, 'index.js'))) return dir;
  }
  return null;
};

test('own lsp: source filter, TypeScript library lookup and bounded summary', t => {
  assert.equal(isLspSource('src/a.ts'), true);
  assert.equal(isLspSource('src/a.mjs'), true);
  assert.equal(isLspSource('src/a.jsx'), true);
  assert.equal(isLspSource('src/a.py'), true);
  assert.equal(isPythonSource('src/a.py'), true);
  assert.equal(isPythonSource('src/a.js'), false);
  assert.equal(isLspSource('README.md'), false);
  assert.equal(isLspSource('node_modules/pkg/index.js'), false);
  const workspace = tempDir(t);
  const lib = findTypeScriptLibrary(workspace);
  assert.ok(lib && lib.replace(/\\/g, '/').endsWith('typescript/lib/typescript.js'), `the app TypeScript package is the fallback: ${lib}`);
  const many = Array.from({ length: 100 }, (_, i) => ({
    file: 'src/big.js', line: i + 1, column: 1, severity: 'error', code: 2322,
    message: `Type 'string' is not assignable to type 'number' ${'x'.repeat(100)}`,
  }));
  const summary = formatLspOutput(many, { errors: 100, warnings: 0, files: ['src/big.js'], typescriptVersion: '5.9.3' });
  assert.ok(summary.length <= LSP_CHARS_LIMIT, `the summary is bounded, got ${summary.length}`);
  assert.ok(summary.split('\n').length <= LSP_LINE_LIMIT + 2, 'the summary keeps a bounded number of lines');
  assert.match(summary, /src\/big\.js\(1,1\): error TS2322:/);
  assert.equal(formatLspOutput([], { errors: 0, warnings: 0, files: ['src/a.js'], typescriptVersion: '5.9.3' }), 'TypeScript 5.9.3 diagnostics: 0 errors, 0 warnings in 1 file');
  const pythonSummary = formatLspOutput([
    { file: 'src/a.py', line: 2, column: 1, severity: 'error', code: 0, rule: 'reportArgumentType', message: 'bad type' },
  ], { errors: 1, warnings: 0, files: ['src/a.py'], server: 'pyright', version: '1.1.0' });
  assert.match(pythonSummary, /Python \(pyright 1\.1\.0\) diagnostics: 1 error, 0 warnings in 1 file/);
  assert.match(pythonSummary, /src\/a\.py\(2,1\): error reportArgumentType: bad type/);
});

test('own lsp: the TypeScript language service reports the type error before the fix and none after it', async t => {
  if (!tsSandboxAvailable()) {
    t.skip('no read-only sandbox for TypeScript diagnostics on this machine');
    return;
  }
  const workspace = tempDir(t);
  writeFiles(workspace, TYPECHECK_PROJECT);
  const before = await runLspDiagnostics({ workspace, changedFiles: ['src/value.js'] });
  assert.equal(before.ran, true, before.reason);
  assert.ok(['node-permission', 'bwrap', 'wsl-bwrap'].includes(before.sandbox), `a read-only sandbox ran the query: ${before.sandbox}`);
  assert.equal(before.server, 'typescript');
  assert.equal(before.passed, false);
  assert.equal(before.errors, 1);
  assert.equal(before.warnings, 0);
  assert.ok(Number.isFinite(before.durationMs) && before.durationMs >= 0, 'the time per query is measured');
  assert.equal(before.diagnostics[0].file, 'src/value.js');
  assert.equal(before.diagnostics[0].severity, 'error');
  assert.equal(before.diagnostics[0].code, 2345);
  assert.ok(before.diagnostics[0].line >= 1 && before.diagnostics[0].column >= 1);
  assert.match(before.output, /src\/value\.js\(\d+,\d+\): error TS2345:/);
  assert.match(before.output, /string.*number/is);
  writeFileSync(join(workspace, 'src', 'value.js'), FIXED_VALUE);
  const after = await runLspDiagnostics({ workspace, changedFiles: ['src/value.js'] });
  assert.equal(after.ran, true, after.reason);
  assert.equal(after.passed, true);
  assert.equal(after.errors, 0);
  assert.match(after.output, /0 errors, 0 warnings/);
});

test('own lsp: TypeScript in the kernel sandbox checks a type: module project with the app package', async t => {
  if (!pySandboxAvailable()) {
    t.skip('no read-only kernel sandbox for TypeScript diagnostics on this machine');
    return;
  }
  const workspace = tempDir(t);
  writeFiles(workspace, TYPECHECK_PROJECT);
  const result = await runLspDiagnostics({ workspace, changedFiles: ['src/value.js'], networkPermission: false });
  assert.equal(result.ran, true, result.reason);
  assert.ok(['bwrap', 'wsl-bwrap'].includes(result.sandbox), `the kernel sandbox ran the query: ${result.sandbox}`);
  assert.equal(result.server, 'typescript');
  assert.equal(result.passed, false);
  assert.equal(result.errors, 1);
  assert.equal(result.diagnostics[0].code, 2345);
});

test('own lsp: TypeScript in the kernel sandbox reports the error before the fix and none after it with the project package', async t => {
  if (!pySandboxAvailable()) {
    t.skip('no read-only kernel sandbox for TypeScript diagnostics on this machine');
    return;
  }
  const projectTypeScript = join(root, 'node_modules', 'typescript');
  if (!existsSync(join(projectTypeScript, 'lib', 'typescript.js'))) {
    t.skip('the project TypeScript package is not installed');
    return;
  }
  const workspace = tempDir(t);
  writeFiles(workspace, TYPECHECK_PROJECT);
  const target = join(workspace, 'node_modules', 'typescript');
  mkdirSync(dirname(target), { recursive: true });
  cpSync(projectTypeScript, target, { recursive: true });
  const before = await runLspDiagnostics({ workspace, changedFiles: ['src/value.js'], networkPermission: false });
  assert.equal(before.ran, true, before.reason);
  assert.ok(['bwrap', 'wsl-bwrap'].includes(before.sandbox), `the kernel sandbox ran the query: ${before.sandbox}`);
  assert.equal(before.server, 'typescript');
  assert.equal(before.passed, false);
  assert.equal(before.errors, 1);
  assert.equal(before.warnings, 0);
  assert.ok(Number.isFinite(before.durationMs) && before.durationMs >= 0, 'the time per query is measured');
  assert.equal(before.diagnostics[0].file, 'src/value.js');
  assert.equal(before.diagnostics[0].code, 2345);
  assert.match(before.output, /TypeScript .* diagnostics: 1 error, 0 warnings/);
  assert.match(before.output, /src\/value\.js\(\d+,\d+\): error TS2345:/);
  writeFileSync(join(workspace, 'src', 'value.js'), FIXED_VALUE);
  const after = await runLspDiagnostics({ workspace, changedFiles: ['src/value.js'], networkPermission: false });
  assert.equal(after.ran, true, after.reason);
  assert.ok(['bwrap', 'wsl-bwrap'].includes(after.sandbox), `the kernel sandbox ran the query: ${after.sandbox}`);
  assert.equal(after.server, 'typescript');
  assert.equal(after.passed, true);
  assert.equal(after.errors, 0);
  assert.equal(after.warnings, 0);
  assert.match(after.output, /TypeScript .* diagnostics: 0 errors, 0 warnings/);
});

test('own lsp: no changed source file or no folder reports why and never throws', async t => {
  const workspace = tempDir(t);
  const notSource = await runLspDiagnostics({ workspace, changedFiles: ['README.md'] });
  assert.equal(notSource.ran, false);
  assert.match(notSource.reason, /No changed TypeScript, JavaScript or Python file/);
  const missing = await runLspDiagnostics({ workspace: join(workspace, 'missing'), changedFiles: ['src/a.js'] });
  assert.equal(missing.ran, false);
  assert.match(missing.reason, /does not exist/);
  const empty = await runLspDiagnostics({ workspace: '', changedFiles: ['src/a.js'] });
  assert.equal(empty.ran, false);
  assert.match(empty.reason, /no folder/);
  const cancelled = new AbortController();
  cancelled.abort();
  writeFiles(workspace, TYPECHECK_PROJECT);
  const aborted = await runLspDiagnostics({ workspace, changedFiles: ['src/value.js'], signal: cancelled.signal });
  assert.equal(aborted.cancelled, true);
});

const PYTHON_WITH_ERROR = 'def add(a: int, b: int) -> int:\n    return a + b\n\nvalue: int = add("one", 2)\n';
const PYTHON_FIXED = 'def add(a: int, b: int) -> int:\n    return a + b\n\nvalue: int = add(1, 2)\n';
const FAKE_PYRIGHT = [
  "const fs = require('node:fs');",
  "const path = require('node:path');",
  "const files = process.argv.slice(2).filter(arg => !arg.startsWith('--'));",
  "const target = files[0];",
  "const abs = path.resolve(process.cwd(), target);",
  "const text = fs.readFileSync(abs, 'utf8');",
  "const diagnostics = text.includes('\"one\"') ? [{",
  "  file: abs, severity: 'error', rule: 'reportArgumentType',",
  "  message: 'Argument of type \"str\" cannot be assigned to parameter \"a\"',",
  "  range: { start: { line: 3, character: 12 }, end: { line: 3, character: 17 } },",
  "}] : [];",
  "process.stdout.write(JSON.stringify({ version: '1.1.0-stub', generalDiagnostics: diagnostics, summary: { errors: diagnostics.length, warnings: 0, informations: 0 } }));",
  "process.exit(diagnostics.length ? 1 : 0);",
  '',
].join('\n');
const FAKE_PYLSP = [
  "const send = message => {",
  "  const body = JSON.stringify({ jsonrpc: '2.0', ...message });",
  "  process.stdout.write('Content-Length: ' + Buffer.byteLength(body, 'utf8') + '\\r\\n\\r\\n' + body);",
  "};",
  "let buffer = Buffer.alloc(0);",
  "const handle = message => {",
  "  if (message.method === 'initialize' && message.id !== undefined) {",
  "    send({ id: message.id, result: { capabilities: { textDocumentSync: 1 } } });",
  "  } else if (message.method === 'textDocument/didOpen') {",
  "    const doc = message.params.textDocument;",
  "    const text = String(doc.text || '');",
  "    const diagnostics = text.includes('undefined_name') ? [{",
  "      range: { start: { line: 1, character: 0 }, end: { line: 1, character: 14 } },",
  "      severity: 1, code: 'E0602', source: 'pylsp', message: 'Undefined variable \"undefined_name\"',",
  "    }] : [];",
  "    send({ method: 'textDocument/publishDiagnostics', params: { uri: doc.uri, diagnostics } });",
  "  } else if (message.method === 'shutdown' && message.id !== undefined) {",
  "    send({ id: message.id, result: null });",
  "  } else if (message.method === 'exit') {",
  "    process.exit(0);",
  "  } else if (message.id !== undefined && message.method) {",
  "    send({ id: message.id, result: null });",
  "  }",
  "};",
  "process.stdin.on('data', chunk => {",
  "  buffer = Buffer.concat([buffer, chunk]);",
  "  for (;;) {",
  "    const headerEnd = buffer.indexOf('\\r\\n\\r\\n');",
  "    if (headerEnd === -1) break;",
  "    const header = buffer.subarray(0, headerEnd).toString('utf8');",
  "    const match = /content-length:\\s*(\\d+)/i.exec(header);",
  "    if (!match) { buffer = buffer.subarray(headerEnd + 4); continue; }",
  "    const length = Number(match[1]);",
  "    if (buffer.length < headerEnd + 4 + length) break;",
  "    const body = buffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString('utf8');",
  "    buffer = buffer.subarray(headerEnd + 4 + length);",
  "    let parsed; try { parsed = JSON.parse(body); } catch { continue; }",
  "    handle(parsed);",
  "  }",
  "});",
  '',
].join('\n');
const FAKE_PYTHON_PYLSP = String.raw`import json, os, sys

def send(message):
    body = json.dumps({"jsonrpc": "2.0", **message}).encode("utf-8")
    sys.stdout.buffer.write(("Content-Length: %d\r\n\r\n" % len(body)).encode("ascii") + body)
    sys.stdout.buffer.flush()

def read_message():
    header = b""
    while b"\r\n\r\n" not in header:
        byte = sys.stdin.buffer.read(1)
        if not byte:
            return None
        header += byte
    length = 0
    for line in header.decode("utf-8").splitlines():
        if line.lower().startswith("content-length:"):
            length = int(line.split(":", 1)[1].strip())
    if length <= 0:
        return None
    return json.loads(sys.stdin.buffer.read(length).decode("utf-8"))

while True:
    message = read_message()
    if message is None:
        break
    method = message.get("method")
    if method == "initialize":
        send({"id": message.get("id"), "result": {"capabilities": {"textDocumentSync": 1}}})
    elif method == "textDocument/didOpen":
        document = message["params"]["textDocument"]
        text = document.get("text", "")
        write_blocked = True
        try:
            with open("src/app.py", "a", encoding="utf-8") as handle:
                handle.write("HACK")
            write_blocked = False
        except OSError:
            pass
        venv_write_blocked = True
        try:
            with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "pwned.txt"), "w", encoding="utf-8") as handle:
                handle.write("HACK")
            venv_write_blocked = False
        except OSError:
            pass
        sandbox_ok = write_blocked and venv_write_blocked and not os.path.exists(".env")
        diagnostics = []
        if not sandbox_ok:
            diagnostics.append({"range": {"start": {"line": 0, "character": 0}}, "severity": 1, "code": "SANDBOX", "message": "sandbox write or secret check failed"})
        if "undefined_name" in text:
            diagnostics.append({"range": {"start": {"line": 1, "character": 0}}, "severity": 1, "code": "E0602", "message": "Undefined variable undefined_name"})
        send({"method": "textDocument/publishDiagnostics", "params": {"uri": document["uri"], "diagnostics": diagnostics}})
    elif message.get("id") is not None and method:
        send({"id": message["id"], "result": None})
`;
const FAKE_PYRIGHT_RO = [
  "const fs = require('node:fs');",
  "const path = require('node:path');",
  "const files = process.argv.slice(2).filter(arg => !arg.startsWith('--'));",
  "const abs = path.resolve(process.cwd(), files[0]);",
  "const text = fs.readFileSync(abs, 'utf8');",
  "let writeBlocked = false; try { fs.writeFileSync(abs, 'HACK'); } catch { writeBlocked = true; }",
  "const secretVisible = fs.existsSync(path.resolve(process.cwd(), '.env'));",
  "const ok = text.includes('\"one\"') && writeBlocked && !secretVisible;",
  "const message = ok ? 'sandbox ok' : ('writeBlocked=' + writeBlocked + ' secretVisible=' + secretVisible);",
  "const diagnostics = ok ? [{ file: abs, severity: 'error', rule: 'reportArgumentType', message, range: { start: { line: 3, character: 12 }, end: { line: 3, character: 17 } } }] : [];",
  "process.stdout.write(JSON.stringify({ version: '1.1.0-stub', generalDiagnostics: diagnostics, summary: { errors: diagnostics.length, warnings: 0, informations: 0 } }));",
  "process.exit(diagnostics.length ? 1 : 0);",
  '',
].join('\n');

test('own lsp: Python diagnostics use the project pyright when it is present and find the error before the fix', async t => {
  if (!pySandboxAvailable()) {
    t.skip('no read-only kernel sandbox for Python diagnostics on this machine');
    return;
  }
  const workspace = tempDir(t, 'nostroma-lsp-pyright-');
  writeFiles(workspace, {
    'src/app.py': PYTHON_WITH_ERROR,
    'node_modules/pyright/bin/pyright': FAKE_PYRIGHT,
  });
  const before = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'] });
  assert.equal(before.ran, true, before.reason);
  assert.ok(['bwrap', 'wsl-bwrap'].includes(before.sandbox), `the kernel sandbox ran the query: ${before.sandbox}`);
  assert.equal(before.server, 'pyright');
  assert.equal(before.version, '1.1.0-stub');
  assert.equal(before.passed, false);
  assert.equal(before.errors, 1);
  assert.equal(before.warnings, 0);
  assert.ok(Number.isFinite(before.durationMs) && before.durationMs >= 0, 'the time per query is measured');
  assert.equal(before.diagnostics[0].file, 'src/app.py');
  assert.equal(before.diagnostics[0].line, 4);
  assert.equal(before.diagnostics[0].column, 13);
  assert.equal(before.diagnostics[0].severity, 'error');
  assert.equal(before.diagnostics[0].rule, 'reportArgumentType');
  assert.match(before.output, /Python \(pyright 1\.1\.0-stub\) diagnostics: 1 error, 0 warnings in 1 file/);
  assert.match(before.output, /src\/app\.py\(4,13\): error reportArgumentType:/);
  writeFileSync(join(workspace, 'src', 'app.py'), PYTHON_FIXED);
  const after = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'] });
  assert.equal(after.ran, true, after.reason);
  assert.equal(after.passed, true);
  assert.equal(after.errors, 0);
  assert.match(after.output, /Python \(pyright 1\.1\.0-stub\) diagnostics: 0 errors, 0 warnings in 1 file/);
});

test('own lsp: real pyright finds the error before the fix and none after it', async t => {
  if (!pySandboxAvailable()) {
    t.skip('no read-only kernel sandbox for Python diagnostics on this machine');
    return;
  }
  const packageDir = realPyrightPackage();
  const workspace = tempDir(t, 'nostroma-lsp-real-pyright-');
  writeFiles(workspace, { 'src/app.py': PYTHON_WITH_ERROR });
  if (packageDir) {
    mkdirSync(join(workspace, 'node_modules'), { recursive: true });
    cpSync(packageDir, join(workspace, 'node_modules', 'pyright'), { recursive: true });
  }
  const before = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'] });
  if (!packageDir && (before.ran !== true || before.server !== 'pyright')) {
    t.skip('real pyright is not installed inside the sandbox');
    return;
  }
  assert.equal(before.ran, true, before.reason);
  assert.ok(['bwrap', 'wsl-bwrap'].includes(before.sandbox), `the kernel sandbox ran the query: ${before.sandbox}`);
  assert.equal(before.server, 'pyright');
  assert.match(String(before.version ?? ''), /^\d+\.\d+\.\d+/, `a real pyright version was reported: ${before.version}`);
  assert.doesNotMatch(String(before.version ?? ''), /stub/i);
  assert.equal(before.passed, false);
  assert.equal(before.errors, 1);
  assert.equal(before.warnings, 0);
  assert.ok(Number.isFinite(before.durationMs) && before.durationMs >= 0, 'the time per query is measured');
  assert.equal(before.diagnostics[0].file, 'src/app.py');
  assert.equal(before.diagnostics[0].line, 4);
  assert.equal(before.diagnostics[0].severity, 'error');
  assert.equal(before.diagnostics[0].rule, 'reportArgumentType');
  assert.match(before.output, /Python \(pyright [\d.]+\) diagnostics: 1 error, 0 warnings in 1 file/);
  assert.match(before.output, /src\/app\.py\(4,\d+\): error reportArgumentType:/);
  writeFileSync(join(workspace, 'src', 'app.py'), PYTHON_FIXED);
  const after = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'] });
  assert.equal(after.ran, true, after.reason);
  assert.equal(after.server, 'pyright');
  assert.equal(after.passed, true);
  assert.equal(after.errors, 0);
  assert.equal(after.warnings, 0);
  assert.match(after.output, /Python \(pyright [\d.]+\) diagnostics: 0 errors, 0 warnings in 1 file/);
  assert.equal(readFileSync(join(workspace, 'src', 'app.py'), 'utf8'), PYTHON_FIXED);
});

test('own lsp: Python diagnostics use pylsp from the project .venv over the language server protocol', async t => {
  if (!pySandboxAvailable()) {
    t.skip('no read-only kernel sandbox for Python diagnostics on this machine');
    return;
  }
  const workspace = tempDir(t, 'nostroma-lsp-pylsp-');
  writeFiles(workspace, {
    'src/calc.py': 'x = 1\ny = undefined_name\n',
    '.venv/pyvenv.cfg': 'home = /usr/bin\n',
    '.venv/bin/python': '',
    '.venv/bin/pylsp': `#!/usr/bin/env node\n${FAKE_PYLSP}`,
  });
  try { chmodSync(join(workspace, '.venv', 'bin', 'pylsp'), 0o755); } catch { /* Windows ignores the bit; the mirror grants execute */ }
  const before = await runLspDiagnostics({ workspace, changedFiles: ['src/calc.py'] });
  assert.equal(before.ran, true, before.reason);
  assert.ok(['bwrap', 'wsl-bwrap'].includes(before.sandbox), `the kernel sandbox ran the query: ${before.sandbox}`);
  assert.equal(before.server, 'pylsp');
  assert.equal(before.passed, false);
  assert.equal(before.errors, 1);
  assert.equal(before.diagnostics[0].file, 'src/calc.py');
  assert.equal(before.diagnostics[0].line, 2);
  assert.equal(before.diagnostics[0].column, 1);
  assert.equal(before.diagnostics[0].severity, 'error');
  assert.equal(before.diagnostics[0].rule, 'E0602');
  assert.match(before.output, /Python \(pylsp\) diagnostics: 1 error, 0 warnings in 1 file/);
  assert.match(before.output, /src\/calc\.py\(2,1\): error E0602:/);
  writeFileSync(join(workspace, 'src', 'calc.py'), 'x = 1\ny = 2\n');
  const after = await runLspDiagnostics({ workspace, changedFiles: ['src/calc.py'] });
  assert.equal(after.ran, true, after.reason);
  assert.equal(after.passed, true);
  assert.equal(after.errors, 0);
});

test('own lsp: pylsp in a read-only Windows AppContainer finds the error before the fix and none after it', async t => {
  if (appContainerSkip(t)) return;
  const workspace = tempDir(t, 'nostroma-lsp-win-pylsp-');
  writeFiles(workspace, {
    'src/app.py': 'x = 1\ny = undefined_name\n',
    '.env': 'SECRET=1\n',
  });
  if (!makeWindowsVenv(workspace, { 'pylsp.py': FAKE_PYTHON_PYLSP })) {
    t.skip('could not create a Windows .venv for the AppContainer test');
    return;
  }
  const before = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'], windowsBackend: 'appcontainer' });
  assert.equal(before.ran, true, before.reason);
  assert.equal(before.sandbox, WIN_APP_CONTAINER);
  assert.equal(before.server, 'pylsp');
  assert.equal(before.passed, false);
  assert.equal(before.errors, 1);
  assert.equal(before.warnings, 0);
  assert.equal(before.diagnostics[0].file, 'src/app.py');
  assert.equal(before.diagnostics[0].line, 2);
  assert.equal(before.diagnostics[0].column, 1);
  assert.equal(before.diagnostics[0].rule, 'E0602');
  assert.match(before.output, /Python \(pylsp\) diagnostics: 1 error, 0 warnings in 1 file/);
  assert.equal(readFileSync(join(workspace, 'src', 'app.py'), 'utf8'), 'x = 1\ny = undefined_name\n', 'the real file is untouched');
  assert.equal(readFileSync(join(workspace, '.env'), 'utf8'), 'SECRET=1\n', 'the real secret file is untouched');
  assert.equal(existsSync(join(workspace, '.venv', 'Lib', 'site-packages', 'pwned.txt')), false, 'the project .venv is read-only');
  writeFileSync(join(workspace, 'src', 'app.py'), 'x = 1\ny = 2\n');
  const after = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'], windowsBackend: 'appcontainer' });
  assert.equal(after.ran, true, after.reason);
  assert.equal(after.sandbox, WIN_APP_CONTAINER);
  assert.equal(after.server, 'pylsp');
  assert.equal(after.passed, true);
  assert.equal(after.errors, 0);
  assert.equal(after.warnings, 0);
  assert.equal(readFileSync(join(workspace, 'src', 'app.py'), 'utf8'), 'x = 1\ny = 2\n');
  assert.equal(existsSync(join(workspace, '.venv', 'Lib', 'site-packages', 'pwned.txt')), false, 'the mirror and .venv stay read-only after the fix');
});

test('own lsp: pyright in a read-only Windows AppContainer blocks writes, hides .env and finds the error before the fix', async t => {
  if (appContainerSkip(t)) return;
  const workspace = tempDir(t, 'nostroma-lsp-win-pyright-');
  const secret = 'sk-live-APPCONTAINER1234567890';
  writeFiles(workspace, {
    'src/app.py': PYTHON_WITH_ERROR,
    'node_modules/pyright/bin/pyright': FAKE_PYRIGHT_RO,
    '.env': `API_TOKEN=${secret}\n`,
  });
  const before = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'], windowsBackend: 'appcontainer' });
  assert.equal(before.ran, true, before.reason);
  assert.equal(before.sandbox, WIN_APP_CONTAINER);
  assert.equal(before.server, 'pyright');
  assert.equal(before.version, '1.1.0-stub');
  assert.equal(before.passed, false);
  assert.equal(before.errors, 1);
  assert.equal(before.warnings, 0);
  assert.equal(before.diagnostics[0].file, 'src/app.py');
  assert.equal(before.diagnostics[0].line, 4);
  assert.equal(before.diagnostics[0].column, 13);
  assert.equal(before.diagnostics[0].severity, 'error');
  assert.equal(before.diagnostics[0].rule, 'reportArgumentType');
  assert.equal(before.diagnostics[0].message, 'sandbox ok');
  assert.equal(before.output.includes(secret), false);
  assert.equal(readFileSync(join(workspace, 'src', 'app.py'), 'utf8'), PYTHON_WITH_ERROR, 'the real file is untouched');
  assert.equal(readFileSync(join(workspace, '.env'), 'utf8'), `API_TOKEN=${secret}\n`, 'the real secret file is untouched');
  writeFileSync(join(workspace, 'src', 'app.py'), PYTHON_FIXED);
  const after = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'], windowsBackend: 'appcontainer' });
  assert.equal(after.ran, true, after.reason);
  assert.equal(after.sandbox, WIN_APP_CONTAINER);
  assert.equal(after.server, 'pyright');
  assert.equal(after.version, '1.1.0-stub');
  assert.equal(after.passed, true);
  assert.equal(after.errors, 0);
  assert.equal(after.warnings, 0);
  assert.match(after.output, /Python \(pyright 1\.1\.0-stub\) diagnostics: 0 errors, 0 warnings in 1 file/);
  assert.equal(readFileSync(join(workspace, 'src', 'app.py'), 'utf8'), PYTHON_FIXED);
});

test('own lsp: real pyright in a read-only Windows AppContainer finds the error before the fix and none after it', async t => {
  if (appContainerSkip(t)) return;
  const packageDir = realPyrightPackage();
  if (!packageDir) {
    t.skip('real pyright is not installed');
    return;
  }
  const workspace = tempDir(t, 'nostroma-lsp-win-real-pyright-');
  writeFiles(workspace, { 'src/app.py': PYTHON_WITH_ERROR });
  mkdirSync(join(workspace, 'node_modules'), { recursive: true });
  cpSync(packageDir, join(workspace, 'node_modules', 'pyright'), { recursive: true });
  const before = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'], windowsBackend: 'appcontainer' });
  assert.equal(before.ran, true, before.reason);
  assert.equal(before.sandbox, WIN_APP_CONTAINER);
  assert.equal(before.server, 'pyright');
  assert.match(String(before.version ?? ''), /^\d+\.\d+\.\d+/, `a real pyright version was reported: ${before.version}`);
  assert.equal(before.passed, false);
  assert.equal(before.errors, 1);
  assert.equal(before.warnings, 0);
  assert.equal(before.diagnostics[0].file, 'src/app.py');
  assert.equal(before.diagnostics[0].line, 4);
  assert.equal(before.diagnostics[0].rule, 'reportArgumentType');
  assert.equal(readFileSync(join(workspace, 'src', 'app.py'), 'utf8'), PYTHON_WITH_ERROR);
  writeFileSync(join(workspace, 'src', 'app.py'), PYTHON_FIXED);
  const after = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'], windowsBackend: 'appcontainer' });
  assert.equal(after.ran, true, after.reason);
  assert.equal(after.sandbox, WIN_APP_CONTAINER);
  assert.equal(after.server, 'pyright');
  assert.equal(after.passed, true);
  assert.equal(after.errors, 0);
  assert.equal(after.warnings, 0);
  assert.equal(readFileSync(join(workspace, 'src', 'app.py'), 'utf8'), PYTHON_FIXED);
});

test('own lsp: Windows without WSL2 chooses AppContainer for Python diagnostics without windowsBackend', t => {
  if (appContainerSkip(t)) return;
  const base = tempDir(t, 'nostroma-lsp-auto-appcontainer-');
  const fakeBin = join(base, 'bin');
  const workspace = join(base, 'workspace');
  mkdirSync(fakeBin, { recursive: true });
  writeFiles(workspace, {
    'src/app.py': PYTHON_WITH_ERROR,
    'node_modules/pyright/bin/pyright': FAKE_PYRIGHT_RO,
  });
  const where = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe');
  assert.equal(existsSync(where), true, 'where.exe exists to stand in for a failing wsl.exe');
  copyFileSync(where, join(fakeBin, 'wsl.exe'));
  const lspUrl = new URL('../server/agent/own-lsp.mjs', import.meta.url).href;
  const sandboxUrl = new URL('../server/agent/own-sandbox.mjs', import.meta.url).href;
  const winUrl = new URL('../server/agent/own-win-appcontainer.mjs', import.meta.url).href;
  const probePath = join(base, 'probe.mjs');
  writeFileSync(probePath, [
    `import { runLspDiagnostics } from ${JSON.stringify(lspUrl)};`,
    `import { kernelSandboxBackend } from ${JSON.stringify(sandboxUrl)};`,
    `import { WIN_APP_CONTAINER, windowsAppContainerBackend } from ${JSON.stringify(winUrl)};`,
    'const workspace = process.argv[2];',
    "const kernel = kernelSandboxBackend('win32');",
    "if (kernel.ok) { console.log(JSON.stringify({ error: 'fake wsl.exe was accepted as a kernel backend' })); process.exit(2); }",
    "const backend = windowsAppContainerBackend('win32');",
    "if (!backend.ok) { console.log(JSON.stringify({ error: 'AppContainer unavailable: ' + backend.reason })); process.exit(3); }",
    "const result = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'], timeoutMs: 60000 });",
    'console.log(JSON.stringify({ kernelOk: kernel.ok, ran: result.ran, sandbox: result.sandbox, server: result.server, errors: result.errors, reason: result.reason ?? null }));',
    "const good = result.ran === true && result.sandbox === WIN_APP_CONTAINER && result.server === 'pyright' && result.errors === 1;",
    'if (!good) process.exit(1);',
    '',
  ].join('\n'));
  const env = { ...process.env, PATH: `${fakeBin};${process.env.PATH ?? ''}` };
  delete env.NOSTROMA_SANDBOX_BACKEND;
  const child = spawnSync(process.execPath, [probePath, workspace], {
    cwd: base, env, encoding: 'utf8', timeout: 180_000, windowsHide: true,
  });
  const output = `${child.stdout ?? ''}${child.stderr ?? ''}`;
  assert.equal(child.error, undefined, `the child probe ran: ${child.error?.message ?? ''}`);
  let report = null;
  try { report = JSON.parse(child.stdout?.trim().split(/\r?\n/).at(-1) ?? ''); } catch { /* asserted below */ }
  assert.ok(report, `the child probe printed a JSON report: ${output}`);
  assert.equal(report.error ?? null, null, `the fake wsl.exe probe failed: ${output}`);
  assert.equal(report.kernelOk, false, 'the kernel probe reports no WSL2');
  assert.equal(report.ran, true, `Python diagnostics ran: ${output}`);
  assert.equal(report.sandbox, WIN_APP_CONTAINER, `automatic selection used AppContainer without windowsBackend: ${output}`);
  assert.equal(report.server, 'pyright');
  assert.equal(report.errors, 1);
  assert.equal(child.status, 0, `the child probe passed: ${output}`);
});

test('own lsp: Windows AppContainer with no Python server reports the no-server reason', async t => {
  if (appContainerSkip(t)) return;
  const workspace = tempDir(t, 'nostroma-lsp-win-pynone-');
  writeFiles(workspace, { 'src/app.py': 'print(1)\n' });
  const result = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'], windowsBackend: 'appcontainer' });
  if (result.ran === true) {
    assert.equal(result.passed, true, 'a globally installed Python server finds no error in the clean file');
    assert.equal(result.errors, 0);
    return;
  }
  assert.equal(result.ran, false);
  assert.equal(result.sandbox, WIN_APP_CONTAINER);
  assert.equal(result.reason, NO_SANDBOXED_PYTHON_SERVER_REASON);
});

test('own lsp: Python with no pylsp or pyright reports why and never throws', async t => {
  const workspace = tempDir(t, 'nostroma-lsp-pynone-');
  writeFiles(workspace, { 'src/app.py': 'print(1)\n' });
  const result = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'] });
  if (result.ran === true) {
    assert.equal(result.passed, true, 'a Python server installed on this machine finds no error in the clean file');
    assert.equal(result.errors, 0);
    return;
  }
  assert.equal(result.ran, false);
  assert.equal(result.passed, null);
  assert.equal(result.errors, 0);
  if (pySandboxAvailable() || nativeWindowsRequested(process.platform)) {
    assert.equal(result.reason, NO_SANDBOXED_PYTHON_SERVER_REASON);
    assert.match(result.reason, /pylsp/);
    assert.match(result.reason, /pyright/);
  } else {
    assert.equal(result.reason, NO_SANDBOX_REASON);
  }
});

test('own lsp: a Python edit with no language server reports it and the turn goes on', async t => {
  const workspace = tempDir(t, 'nostroma-lsp-pyturn-');
  writeFiles(workspace, { 'src/app.py': 'value = 1\n' });
  const probe = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'] });
  const rig = lspRig(t, { lspDiagnostics: true });
  rig.steps.push(
    { tool: 'read', args: { file_path: 'src/app.py' } },
    { tool: 'edit', args: { file_path: 'src/app.py', old_string: 'value = 1', new_string: 'value = 2' } },
    { content: 'Changed the value to 2.' },
  );
  const frames = [];
  const result = await rig.runtime.runTurn({
    chatId: 'lsp-py-turn', message: 'Change value to 2.', workspacePath: workspace,
    mode: 'bypass', canAsk: false, thinking: 'Off', onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(readFileSync(join(workspace, 'src', 'app.py'), 'utf8'), 'value = 2\n');
  assert.equal(rig.requests.length, 3, 'the turn continues after the edit');
  const message = lastUser(rig.requests[2]);
  assert.match(message, /Editor diagnostics after your edit:/);
  const cards = lspCards(frames);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].state, 'done');
  if (probe.ran !== true) {
    assert.match(message, /no diagnostics ran/);
    assert.ok(message.includes(probe.reason), 'the message carries the reason the diagnostics did not run');
    assert.equal(cards[0].lspRan, false);
  }
});

test('own lsp: the Python read-only sandbox blocks writes inside the mirror and hides .env', async t => {
  if (!pySandboxAvailable()) {
    t.skip('no read-only kernel sandbox for Python diagnostics on this machine');
    return;
  }
  const workspace = tempDir(t, 'nostroma-lsp-ro-');
  writeFiles(workspace, {
    'src/app.py': PYTHON_WITH_ERROR,
    'node_modules/pyright/bin/pyright': FAKE_PYRIGHT_RO,
    '.env': 'SECRET=1\n',
  });
  const result = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'] });
  assert.equal(result.ran, true, result.reason);
  assert.equal(result.errors, 1);
  assert.equal(result.diagnostics[0].message, 'sandbox ok');
  assert.equal(readFileSync(join(workspace, 'src', 'app.py'), 'utf8'), PYTHON_WITH_ERROR, 'the real file is untouched');
  assert.equal(readFileSync(join(workspace, '.env'), 'utf8'), 'SECRET=1\n', 'the real secret file is untouched');
});

test('own lsp: the Node read-only sandbox blocks writes and hides secret files', t => {
  if (!nodePermissionGatesNetwork()) {
    t.skip('Node without --allow-net has no read-only network gate on this machine');
    return;
  }
  const workspace = tempDir(t, 'nostroma-lsp-node-ro-');
  writeFiles(workspace, { 'src/a.js': 'export const value = 1;\n', '.env': 'SECRET=1\n' });
  const code = [
    "const fs = require('node:fs');",
    "let writeBlocked = false;",
    "try { fs.writeFileSync('src/a.js', 'HACK'); } catch { writeBlocked = true; }",
    "const secret = fs.existsSync('.env');",
    "const value = fs.readFileSync('src/a.js', 'utf8').trim();",
    'process.stdout.write(JSON.stringify({ writeBlocked, secret, value }));',
  ].join('\n');
  const prepared = prepareReadOnlyNodeSandbox(workspace, { args: ['-e', code], env: process.env });
  assert.equal(prepared.ok, true);
  let parsed = null;
  try {
    const run = spawnSync(prepared.launch.file, prepared.launch.args, {
      cwd: prepared.cwd, env: prepared.env, encoding: 'utf8', timeout: 30_000,
    });
    assert.equal(run.status, 0, run.stderr);
    parsed = JSON.parse(run.stdout);
  } finally {
    prepared.cleanup();
  }
  assert.deepEqual(parsed, { writeBlocked: true, secret: false, value: 'export const value = 1;' });
  assert.equal(readFileSync(join(workspace, 'src', 'a.js'), 'utf8'), 'export const value = 1;\n');
  assert.equal(readFileSync(join(workspace, '.env'), 'utf8'), 'SECRET=1\n');
});

test('own lsp: without a read-only sandbox queries fail closed and report why', async t => {
  const workspace = tempDir(t, 'nostroma-lsp-nosandbox-');
  writeFiles(workspace, { ...TYPECHECK_PROJECT, 'src/app.py': PYTHON_WITH_ERROR });
  const ts = await runLspDiagnostics({ workspace, changedFiles: ['src/value.js'], platform: 'darwin', networkPermission: false });
  assert.equal(ts.ran, false);
  assert.equal(ts.reason, NO_SANDBOX_REASON);
  assert.ok(ts.durationMs < 1000, `fail-closed TypeScript is fast: ${ts.durationMs} ms`);
  const both = await runLspDiagnostics({ workspace, changedFiles: ['src/value.js', 'src/app.py'], platform: 'darwin', networkPermission: false });
  assert.equal(both.ran, false);
  assert.equal(both.reason, NO_SANDBOX_REASON);
  assert.equal(both.diagnostics.length, 0);
  assert.ok(both.durationMs < 1000, `fail-closed TypeScript and Python are fast: ${both.durationMs} ms`);
  assert.equal(readFileSync(join(workspace, 'src', 'app.py'), 'utf8'), PYTHON_WITH_ERROR);
  if (nodePermissionGatesNetwork()) {
    const tsOnly = await runLspDiagnostics({ workspace, changedFiles: ['src/value.js'], platform: 'darwin' });
    assert.equal(tsOnly.ran, true, tsOnly.reason);
    assert.equal(tsOnly.sandbox, 'node-permission');
    const pyOnly = await runLspDiagnostics({ workspace, changedFiles: ['src/app.py'], platform: 'darwin' });
    assert.equal(pyOnly.ran, false);
    assert.equal(pyOnly.reason, NO_SANDBOX_REASON);
  }
});

test('own lsp: the switch is off by default, is saved, and the panel and guide name it', t => {
  const dir = tempDir(t, 'nostroma-lsp-settings-');
  let saved = {};
  const tools = createAgentTools({ read: () => saved, write: value => { saved = value; }, dataDir: dir });
  assert.equal(tools.view().lspDiagnostics, false, 'editor diagnostics are off unless turned on');
  assert.equal(tools.profileView().lspDiagnostics, false);
  tools.update({ lspDiagnostics: true });
  assert.equal(saved.lspDiagnostics, true);
  assert.equal(tools.view().lspDiagnostics, true);
  assert.equal(tools.profileView().lspDiagnostics, true);
  tools.update({ lspDiagnostics: 'yes' });
  assert.equal(saved.lspDiagnostics, true, 'only a real boolean changes the switch');
  tools.update({ lspDiagnostics: false });
  assert.equal(tools.view().lspDiagnostics, false);
  const panel = readFileSync(join(root, 'src', 'components', 'SettingsTools.tsx'), 'utf8');
  assert.match(panel, /lspDiagnostics: boolean;/, 'the panel knows the switch');
  assert.match(panel, /<Collapse id="editor-diagnostics" title="Editor diagnostics" summary=\{tr\(state\.lspDiagnostics \? 'On' : 'Off'\)\}>/);
  assert.match(panel, /role="switch" aria-checked=\{state\.lspDiagnostics\}[\s\S]*?save\(\{ lspDiagnostics: !state\.lspDiagnostics \}\)/);
  assert.match(panel, /Off unless you turn it on/);
  const guide = readFileSync(join(root, 'src', 'components', 'AppGuide.tsx'), 'utf8');
  assert.match(guide, /name: 'Editor diagnostics'/);
});

function lspRig(t, { lspDiagnostics }) {
  const dataDir = tempDir(t, 'nostroma-lsp-data-');
  const local = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
  const steps = [];
  const requests = [];
  const stream = async payload => {
    requests.push(JSON.parse(JSON.stringify(payload.messages ?? [])));
    const step = steps.shift();
    const usage = { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 };
    if (!step) return { content: 'Done.', reasoning: '', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [], usage };
    if (step.tool) {
      return {
        content: '', reasoning: '', finishReason: 'tool_calls', incompleteToolCalls: 0, usage,
        toolCalls: [{ id: `call-${requests.length}`, name: step.tool, arguments: JSON.stringify(step.args ?? {}) }],
      };
    }
    return { content: step.content ?? 'Done.', reasoning: '', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [], usage };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => local, connections: () => [], stream,
    tools: () => ({ off: new Set(DISABLED_GROUPS), reviewTurn: false, projectInstructions: false, checksAfterEdit: false, lspDiagnostics }),
    canAsk: false,
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  return { runtime, steps, requests };
}

const lastUser = messages => [...messages].reverse().find(message => message.role === 'user')?.content ?? '';
const lspCards = frames => {
  const byId = new Map();
  for (const frame of frames) {
    if (frame.type === 'agent-tool' && frame.tool?.lsp === true) byId.set(frame.tool.id, frame.tool);
  }
  return [...byId.values()];
};

test('own lsp: the diagnostics reach the model after an edit and the type error is fixed in the same turn', async t => {
  if (!tsSandboxAvailable()) {
    t.skip('no read-only sandbox for TypeScript diagnostics on this machine');
    return;
  }
  const workspace = tempDir(t);
  writeFiles(workspace, TYPECHECK_PROJECT);
  const rig = lspRig(t, { lspDiagnostics: true });
  rig.steps.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: "double('21')", new_string: "double('21') // still wrong" } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: "double('21') // still wrong", new_string: 'double(21)' } },
    { content: 'Fixed the type error; the editor reports 0 errors.' },
  );
  const frames = [];
  const result = await rig.runtime.runTurn({
    chatId: 'lsp-turn', message: 'Fix the type error in this project.', workspacePath: workspace,
    mode: 'bypass', canAsk: false, thinking: 'Off', onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), FIXED_VALUE);
  assert.equal(rig.requests.length, 4, 'read+edit round, fix round, final answer round');
  const afterFirstEdit = lastUser(rig.requests[2]);
  assert.match(afterFirstEdit, /Editor diagnostics after your edit:/);
  assert.match(afterFirstEdit, /TypeScript .* diagnostics: 1 error, 0 warnings/);
  assert.match(afterFirstEdit, /src\/value\.js\(\d+,\d+\): error TS2345:/);
  assert.match(afterFirstEdit, /If there are errors, fix them with edit/);
  const afterSecondEdit = lastUser(rig.requests[3]);
  assert.match(afterSecondEdit, /Editor diagnostics after your edit:/);
  assert.match(afterSecondEdit, /0 errors, 0 warnings/);
  const cards = lspCards(frames);
  assert.equal(cards.length, 2, 'one diagnostics card per round with an edit');
  assert.equal(cards[0].state, 'done');
  assert.equal(cards[0].lspRan, true);
  assert.equal(cards[0].lspErrors, 1);
  assert.equal(cards[0].lspPassed, false);
  assert.ok(Number.isFinite(cards[0].lspDurationMs) && cards[0].lspDurationMs >= 0, 'the card records how long the query took');
  assert.equal(cards[1].lspErrors, 0);
  assert.equal(cards[1].lspPassed, true);
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('own lsp: with the switch off an edit runs no diagnostics and adds no model round', async t => {
  const workspace = tempDir(t);
  writeFiles(workspace, TYPECHECK_PROJECT);
  const rig = lspRig(t, { lspDiagnostics: false });
  rig.steps.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: "double('21')", new_string: "double('21') // still wrong" } },
    { content: 'Done.' },
  );
  const frames = [];
  const result = await rig.runtime.runTurn({
    chatId: 'lsp-off', message: 'Fix the type error.', workspacePath: workspace,
    mode: 'bypass', canAsk: false, thinking: 'Off', onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(rig.requests.length, 3, 'no extra model round for diagnostics');
  assert.equal(rig.requests.every(messages => !lastUser(messages).includes('Editor diagnostics')), true);
  assert.deepEqual(lspCards(frames), []);
});
