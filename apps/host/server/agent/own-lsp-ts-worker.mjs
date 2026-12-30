/**
 * Short-lived TypeScript diagnostics worker for the own loop's editor diagnostics.
 *
 * Reads one JSON request on stdin: `{ workspace, files }` (files are paths relative to the
 * workspace). Builds a TypeScript language service from the project's own tsconfig.json or
 * jsconfig.json (a small allowJs + checkJs default when the project has none), asks it for the
 * syntactic and semantic diagnostics of those files, and writes one JSON answer on stdout:
 * `{ ok: true, typescript, diagnostics }` or `{ ok: false, error }`. The host runs this worker
 * inside a read-only sandbox (Node's permission model with read-only paths and no write
 * permission, no child processes, no addons and no network, or the read-only kernel sandbox):
 * the workspace is a disposable mirror without secret files, `.git` or `node_modules`, and the
 * TypeScript library path given by the host (which may be the project's own package) is
 * read-only. The worker writes no file.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve } from 'node:path';

const lib = process.argv[2];
const writeAnswer = value => { process.stdout.write(JSON.stringify(value)); };

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
  if (!lib) throw new Error('missing the TypeScript library path');
  const require = createRequire(import.meta.url);
  const ts = require(lib);
  const request = JSON.parse((await readStdin()) || '{}');
  const workspace = resolve(String(request.workspace ?? '.'));
  const changed = (Array.isArray(request.files) ? request.files : [])
    .map(file => String(file ?? '').trim())
    .filter(Boolean)
    .map(file => (isAbsolute(file) ? resolve(file) : resolve(workspace, file)))
    .filter(file => existsSync(file));

  const configPath = ['tsconfig.json', 'jsconfig.json']
    .map(name => join(workspace, name))
    .find(file => existsSync(file));
  let options;
  let rootNames;
  const configDiagnostics = [];
  if (configPath) {
    const read = ts.readConfigFile(configPath, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(read.config ?? {}, ts.sys, workspace, undefined, configPath);
    options = parsed.options;
    rootNames = parsed.fileNames;
    for (const diagnostic of [read.error, ...parsed.errors].filter(Boolean)) configDiagnostics.push(diagnostic);
  } else {
    options = {
      allowJs: true,
      checkJs: true,
      noEmit: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      jsx: ts.JsxEmit.ReactJSX,
    };
    rootNames = changed;
  }

  const scriptFiles = [...new Set([...rootNames, ...changed])];
  const host = {
    getScriptFileNames: () => scriptFiles,
    getScriptVersion: () => '1',
    getScriptSnapshot: file => {
      try { return ts.ScriptSnapshot.fromString(readFileSync(file, 'utf8')); } catch { return undefined; }
    },
    getCurrentDirectory: () => workspace,
    getCompilationSettings: () => options,
    getDefaultLibFileName: own => ts.getDefaultLibFilePath(own),
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
    useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
  };
  const service = ts.createLanguageService(host, ts.createDocumentRegistry());
  const toRel = file => relative(workspace, file).replace(/\\/g, '/');
  const seen = new Set();
  const diagnostics = [];
  const add = diagnostic => {
    const severity = diagnostic.category === ts.DiagnosticCategory.Error ? 'error'
      : diagnostic.category === ts.DiagnosticCategory.Warning ? 'warning' : null;
    if (!severity) return;
    const file = diagnostic.file ? toRel(diagnostic.file.fileName) : '';
    let line = 0;
    let column = 0;
    if (diagnostic.file && Number.isInteger(diagnostic.start)) {
      const at = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
      line = at.line + 1;
      column = at.character + 1;
    }
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ').replace(/\s+/g, ' ').trim();
    const key = `${file}\0${line}\0${column}\0${diagnostic.code}\0${message}`;
    if (seen.has(key)) return;
    seen.add(key);
    diagnostics.push({ file, line, column, severity, code: Number(diagnostic.code) || 0, message });
  };
  for (const diagnostic of configDiagnostics) add(diagnostic);
  for (const file of changed) {
    for (const diagnostic of service.getSyntacticDiagnostics(file)) add(diagnostic);
    for (const diagnostic of service.getSemanticDiagnostics(file)) add(diagnostic);
  }
  diagnostics.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
  service.dispose();
  writeAnswer({ ok: true, typescript: ts.version, diagnostics });
}

main().catch(error => {
  writeAnswer({ ok: false, error: String(error?.message ?? error) });
  process.exitCode = 1;
});
