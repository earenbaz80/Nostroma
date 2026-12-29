/**
 * Minimal capture for the banner page: a 16x8 RGB PNG with the banner background on the top
 * half and the banner text color on the bottom half. A tEXt chunk records the SHA-256 of the
 * normalized stylesheet, so a capture can be matched to the stylesheet it was taken from.
 */
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

const normalize = text => String(text).replace(/\r\n/g, '\n').replace(/\n$/, '');

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let n = 0; n < buffer.length; n += 1) {
    crc ^= buffer[n];
    for (let k = 0; k < 8; k += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

/** Read the .banner background and text colors from a stylesheet. */
export function bannerColors(css) {
  const block = /\.banner\s*\{([^}]*)\}/.exec(String(css))?.[1] ?? '';
  const read = property => {
    const match = new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*(#[0-9a-fA-F]{6})`).exec(block);
    return match ? match[1].toLowerCase() : null;
  };
  return { background: read('background-color') ?? read('background'), color: read('color') };
}

export function capturePng(css) {
  const { background = '#000000', color = '#000000' } = bannerColors(css);
  const width = 16;
  const height = 8;
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const hex = y < height / 2 ? background : color;
    const rgb = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x += 1) {
      row[1 + x * 3] = rgb[0];
      row[2 + x * 3] = rgb[1];
      row[3 + x * 3] = rgb[2];
    }
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const sha = createHash('sha256').update(normalize(css)).digest('hex');
  const text = Buffer.from(`styles-sha256\0${sha}`, 'latin1');
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('tEXt', text),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
