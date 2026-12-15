/**
 * A project as one .zip file.
 *
 * The archive is written here, with node:zlib for the compression, so an export
 * works the same on Windows, macOS and Linux without a system tool. Paths keep
 * their folders inside the archive, at the archive's root.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';

/** The same folders the file list leaves out: build output, caches and history. */
const SKIP_DIRS = new Set(['node_modules', '.git', '.npm-cache', '.nostroma', '.shots', 'dist', '.vite', '__pycache__', '.cache']);

/** An export has to end: a folder with more than this is not packed whole. */
const MAX_FILES = 5000;
const MAX_BYTES = 256 * 1024 * 1024;

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let crc = -1;
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

/** A date as the ZIP format keeps it: DOS date and time, seconds in steps of two. */
function dosStamp(date) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function localHeader({ flags, method, time, date, crc, packed, size, name }) {
  const head = Buffer.alloc(30 + name.length);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE(20, 4);
  head.writeUInt16LE(flags, 6);
  head.writeUInt16LE(method, 8);
  head.writeUInt16LE(time, 10);
  head.writeUInt16LE(date, 12);
  head.writeUInt32LE(crc, 14);
  head.writeUInt32LE(packed, 18);
  head.writeUInt32LE(size, 22);
  head.writeUInt16LE(name.length, 26);
  head.writeUInt16LE(0, 28);
  name.copy(head, 30);
  return head;
}

function centralHeader({ flags, method, time, date, crc, packed, size, name, offset }) {
  const head = Buffer.alloc(46 + name.length);
  head.writeUInt32LE(0x02014b50, 0);
  head.writeUInt16LE(20, 4);
  head.writeUInt16LE(20, 6);
  head.writeUInt16LE(flags, 8);
  head.writeUInt16LE(method, 10);
  head.writeUInt16LE(time, 12);
  head.writeUInt16LE(date, 14);
  head.writeUInt32LE(crc, 16);
  head.writeUInt32LE(packed, 20);
  head.writeUInt32LE(size, 24);
  head.writeUInt16LE(name.length, 28);
  head.writeUInt16LE(0, 30);
  head.writeUInt16LE(0, 32);
  head.writeUInt16LE(0, 34);
  head.writeUInt16LE(0, 36);
  /* A file modes 644, in the high half of the attribute word. */
  head.writeUInt32LE(0o100644 * 0x10000, 38);
  head.writeUInt32LE(offset, 42);
  name.copy(head, 46);
  return head;
}

function endRecord(count, size, offset) {
  const head = Buffer.alloc(22);
  head.writeUInt32LE(0x06054b50, 0);
  head.writeUInt16LE(0, 4);
  head.writeUInt16LE(0, 6);
  head.writeUInt16LE(count, 8);
  head.writeUInt16LE(count, 10);
  head.writeUInt32LE(size, 12);
  head.writeUInt32LE(offset, 16);
  head.writeUInt16LE(0, 20);
  return head;
}

/**
 * Every file under `rootDir`, as archive paths, leaving out the folders the
 * file list hides and stopping at the size floor.
 */
function collect(rootDir) {
  const files = [];
  let total = 0;
  /* Special files are left out quietly; a file the cap leaves out means the
     archive would be incomplete, and the export says so instead of handing it
     over. */
  let skipped = 0;
  let limited = 0;
  const walk = (dir, prefix) => {
    let names = [];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (SKIP_DIRS.has(name) || name === '.DS_Store') continue;
      const full = join(dir, name);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      const rel = prefix ? `${prefix}/${name}` : name;
      if (st.isDirectory()) {
        walk(full, rel);
        continue;
      }
      if (!st.isFile()) {
        skipped++;
        continue;
      }
      if (files.length >= MAX_FILES || total + st.size > MAX_BYTES) {
        limited++;
        continue;
      }
      files.push({ rel, full, mtime: st.mtime });
      total += st.size;
    }
  };
  walk(rootDir, '');
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return { files, skipped, limited };
}

/**
 * The folder as a ZIP archive.
 *
 * A folder the cap cannot hold is not packed at all: `bytes` is null and
 * `limited` says how many files were left out.
 *
 * @param {string} rootDir the project folder
 * @returns {{ bytes: Buffer | null, files: number, skipped: number, limited: number }}
 */
export function zipFolder(rootDir) {
  const { files, skipped, limited } = collect(rootDir);
  if (limited) return { bytes: null, files: files.length, skipped, limited };
  const parts = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    let data;
    try {
      data = readFileSync(file.full);
    } catch {
      /* Gone since the folder was read: it is not in the archive. */
      continue;
    }
    const name = Buffer.from(file.rel, 'utf8');
    const { time, date } = dosStamp(file.mtime);
    let body = data;
    let method = 0;
    if (data.length) {
      const packed = deflateRawSync(data, { level: 6 });
      if (packed.length < data.length) {
        body = packed;
        method = 8;
      }
    }
    const fields = {
      /* Bit 11: the name is UTF-8, so a folder with accents keeps its name. */
      flags: 0x0800,
      method,
      time,
      date,
      crc: crc32(data),
      packed: body.length,
      size: data.length,
      name,
      offset,
    };
    const head = localHeader(fields);
    parts.push(head, body);
    central.push(centralHeader(fields));
    offset += head.length + body.length;
  }

  const catalogue = Buffer.concat(central);
  return { bytes: Buffer.concat([...parts, catalogue, endRecord(central.length, catalogue.length, offset)]), files: central.length, skipped, limited: 0 };
}
