/**
 * Node preload for Python language servers inside the Windows AppContainer sandbox.
 *
 * AppContainer only allows named pipes under \\.\pipe\LOCAL, while Node 24/26 (libuv 1.52)
 * creates child-process pipes under the global \\.\pipe\uv namespace. A Node child such as
 * pyright that calls child_process.execFileSync to ask Python for its search paths then hangs.
 * This preload keeps the same call shape but redirects stdin/stdout/stderr through files in the
 * writable private temp folder, which the container permits; no AppContainer privilege is added.
 */
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const originalExecFileSync = childProcess.execFileSync;

function fileBackedExecFileSync(file, args = [], options = {}) {
  if (!options || typeof options !== 'object' || options.stdio === 'inherit') {
    return originalExecFileSync.call(childProcess, file, args, options);
  }
  const tmp = process.env.TEMP || process.env.TMP || os.tmpdir();
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const stdoutPath = path.join(tmp, `nostroma-child-${stamp}.out`);
  const stderrPath = path.join(tmp, `nostroma-child-${stamp}.err`);
  const stdinPath = options.input !== undefined ? path.join(tmp, `nostroma-child-${stamp}.in`) : null;
  const fds = [];
  let result;
  try {
    if (stdinPath) {
      fs.writeFileSync(stdinPath, options.input);
      fds.push(fs.openSync(stdinPath, 'r'));
    }
    fds.push(fs.openSync(stdoutPath, 'w'));
    fds.push(fs.openSync(stderrPath, 'w'));
    const spawnOptions = { ...options };
    for (const key of ['input', 'stdio', 'encoding', 'maxBuffer']) delete spawnOptions[key];
    const stdio = [stdinPath ? fds[0] : 'ignore', fds[stdinPath ? 1 : 0], fds[stdinPath ? 2 : 1]];
    result = childProcess.spawnSync(file, args, { ...spawnOptions, stdio });
  } finally {
    for (const fd of fds) {
      try { fs.closeSync(fd); } catch { /* already closed */ }
    }
  }
  let stdout;
  let stderr;
  try {
    stdout = fs.readFileSync(stdoutPath);
    stderr = fs.readFileSync(stderrPath);
  } finally {
    for (const filePath of [stdoutPath, stderrPath, stdinPath]) {
      if (!filePath) continue;
      try { fs.unlinkSync(filePath); } catch { /* temp cleanup is best effort */ }
    }
  }
  if (result.error) throw result.error;
  const textOut = stdout.toString('utf8');
  const textErr = stderr.toString('utf8');
  if (result.status !== 0 || result.signal) {
    const error = new Error(`Command failed: ${file}`);
    error.status = result.status;
    error.signal = result.signal;
    error.stdout = stdout;
    error.stderr = stderr;
    error.output = [null, stdout, stderr];
    if (options.encoding) {
      error.stdout = textOut;
      error.stderr = textErr;
    }
    throw error;
  }
  if (!options.encoding || options.encoding === 'buffer') return stdout;
  if (options.encoding === 'utf8' || options.encoding === 'utf-8') return textOut;
  return stdout.toString(options.encoding);
}

childProcess.execFileSync = fileBackedExecFileSync;
