/**
 * QR Code Model 2, byte mode, error correction level M, versions 1 to 9.
 *
 * The desktop uses this for the pairing QR. It is self-contained so the app
 * does not need a QR dependency or a network request. The matrix is exported
 * for tests; `qrSvg` is what the phone panel shows.
 */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function rsDivisor(degree) {
  let result = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(result.length + 1).fill(0);
    for (let j = 0; j < result.length; j++) {
      next[j] ^= result[j];
      next[j + 1] ^= mul(result[j], EXP[i]);
    }
    result = next;
  }
  return result.slice(1); // drop the leading 1: the division loop expects the other coefficients
}

function rsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    for (let i = 0; i < divisor.length; i++) result[i] ^= mul(divisor[i], factor);
  }
  return result;
}

/** Data codewords, ECC codewords per block and block count for level M, versions 1-9. */
const VERSIONS = [
  null,
  { data: 16, ecc: 10, blocks: 1 },
  { data: 28, ecc: 16, blocks: 1 },
  { data: 44, ecc: 26, blocks: 1 },
  { data: 64, ecc: 18, blocks: 2 },
  { data: 86, ecc: 24, blocks: 2 },
  { data: 108, ecc: 16, blocks: 4 },
  { data: 124, ecc: 18, blocks: 4 },
  { data: 154, ecc: 22, blocks: 4 },
  { data: 182, ecc: 22, blocks: 5 },
];

const ALIGN = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
];

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, _y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

export function qrMatrix(text) {
  const bytes = [...Buffer.from(String(text), 'utf8')];
  let version = 0;
  for (let v = 1; v <= 9; v++) {
    const cap = Math.floor((VERSIONS[v].data * 8 - 12) / 8);
    if (bytes.length <= cap) { version = v; break; }
  }
  if (!version) throw new Error('The pairing code is too long for a QR code.');
  const spec = VERSIONS[version];
  const size = 17 + 4 * version;

  // Data bits: byte mode, 8-bit character count for versions 1-9.
  const bits = [];
  const push = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  push(0b0100, 4);
  push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  const capacityBits = spec.data * 8;
  for (let i = 0; i < 4 && bits.length < capacityBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    dataBytes.push(value);
  }
  for (let pad = 0; dataBytes.length < spec.data; pad++) dataBytes.push(pad % 2 ? 0x11 : 0xec);

  // Split into blocks, add Reed-Solomon codewords, then interleave.
  const shortLen = Math.floor(spec.data / spec.blocks);
  const longCount = spec.data % spec.blocks;
  const divisor = rsDivisor(spec.ecc);
  const blocks = [];
  let offset = 0;
  for (let i = 0; i < spec.blocks; i++) {
    const len = shortLen + (i >= spec.blocks - longCount ? 1 : 0);
    const data = dataBytes.slice(offset, offset + len);
    offset += len;
    blocks.push({ data, ecc: rsRemainder(data, divisor) });
  }
  const codewords = [];
  const maxData = Math.max(...blocks.map(b => b.data.length));
  for (let i = 0; i < maxData; i++) for (const block of blocks) if (i < block.data.length) codewords.push(block.data[i]);
  for (let i = 0; i < spec.ecc; i++) for (const block of blocks) codewords.push(block.ecc[i]);
  const dataBits = [];
  for (const cw of codewords) for (let i = 7; i >= 0; i--) dataBits.push((cw >>> i) & 1);

  const base = Array.from({ length: size }, () => new Array(size).fill(false));
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const setFn = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    base[y][x] = !!dark;
    fn[y][x] = true;
  };

  // Finder patterns and their separators.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      setFn(cx + dx, cy + dy, dist !== 2 && dist !== 4);
    }
  }
  // Timing patterns.
  for (let i = 8; i < size - 8; i++) {
    setFn(i, 6, i % 2 === 0);
    setFn(6, i, i % 2 === 0);
  }
  // Alignment patterns, skipping the three finder corners.
  const pos = ALIGN[version];
  for (const cy of pos) for (const cx of pos) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      setFn(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  // Version information (versions 7 and up).
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const vbits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((vbits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFn(a, b, dark);
      setFn(b, a, dark);
    }
  }
  // Reserve the format areas; the final bits depend on the mask.
  const drawFormat = mask => {
    const data = mask; // level M is 00 in the format field
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const fbits = ((data << 10) | rem) ^ 0x5412;
    const bit = i => ((fbits >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) setFn(8, i, bit(i));
    setFn(8, 7, bit(6));
    setFn(8, 8, bit(7));
    setFn(7, 8, bit(8));
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, bit(i));
    setFn(8, size - 8, true);
  };
  drawFormat(0);

  // Put the data bits in the zigzag that leaves the function modules alone.
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!fn[y][x]) base[y][x] = bitIndex < dataBits.length && dataBits[bitIndex++] !== 0;
      }
    }
  }

  const penalty = matrix => {
    let score = 0;
    const run = line => {
      let len = 1;
      for (let i = 1; i < line.length; i++) {
        if (line[i] === line[i - 1]) len++;
        else { if (len >= 5) score += 3 + len - 5; len = 1; }
      }
      if (len >= 5) score += 3 + len - 5;
    };
    for (let y = 0; y < size; y++) run(matrix[y]);
    for (let x = 0; x < size; x++) run(matrix.map(row => row[x]));
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
      const c = matrix[y][x];
      if (matrix[y][x + 1] === c && matrix[y + 1][x] === c && matrix[y + 1][x + 1] === c) score += 3;
    }
    const checkPattern = get => {
      for (let i = 0; i + 11 <= size; i++) {
        const a = [0, 1, 2, 3, 4, 5, 6].every(k => get(i + k) === [true, false, true, true, true, false, true][k]);
        const b = [0, 1, 2, 3, 4, 5, 6].every(k => get(i + 4 + k) === [true, false, true, true, true, false, true][k]);
        if (a && [7, 8, 9, 10].every(k => !get(i + k))) score += 40;
        if (b && [0, 1, 2, 3].every(k => !get(i + k))) score += 40;
      }
    };
    for (let y = 0; y < size; y++) checkPattern(x => matrix[y][x]);
    for (let x = 0; x < size; x++) checkPattern(y => matrix[y][x]);
    let dark = 0;
    for (const row of matrix) for (const cell of row) if (cell) dark++;
    const percent = dark * 100 / (size * size);
    score += 10 * Math.floor(Math.abs(percent - 50) / 5);
    return score;
  };

  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const matrix = base.map(row => row.slice());
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (!fn[y][x] && MASKS[mask](x, y)) matrix[y][x] = !matrix[y][x];
    }
    drawFormat(mask);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (fn[y][x]) matrix[y][x] = base[y][x];
    const score = penalty(matrix);
    if (!best || score < best.score) best = { matrix, score, mask };
  }
  return { size, modules: best.matrix, version, mask: best.mask };
}

export function qrSvg(text, { moduleSize = 6, margin = 4 } = {}) {
  const { size, modules } = qrMatrix(text);
  const total = (size + margin * 2) * moduleSize;
  let path = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (modules[y][x]) path += `M${(x + margin) * moduleSize} ${(y + margin) * moduleSize}h${moduleSize}v${moduleSize}h-${moduleSize}z`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${total}" viewBox="0 0 ${total} ${total}" role="img"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${path}" fill="#17130d" shape-rendering="crispEdges"/></svg>`;
}
