import fs from 'node:fs';
import zlib from 'node:zlib';

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(file) {
  const buffer = fs.readFileSync(file);
  const signature = '89504e470d0a1a0a';
  if (buffer.subarray(0, 8).toString('hex') !== signature) throw new Error(`expected PNG: ${file}`);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  if (bitDepth !== 8 || interlace !== 0) throw new Error(`unsupported PNG encoding in ${file}`);
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`unsupported PNG color type ${colorType} in ${file}`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const rowBytes = width * channels;
  const pixels = Buffer.alloc(rowBytes * height);
  let sourceOffset = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[sourceOffset++];
    const rowOffset = y * rowBytes;
    for (let x = 0; x < rowBytes; x += 1) {
      const source = raw[sourceOffset++];
      const left = x >= channels ? pixels[rowOffset + x - channels] : 0;
      const up = y > 0 ? pixels[rowOffset - rowBytes + x] : 0;
      const upperLeft = y > 0 && x >= channels ? pixels[rowOffset - rowBytes + x - channels] : 0;
      const predictor = filter === 0 ? 0
        : filter === 1 ? left
          : filter === 2 ? up
            : filter === 3 ? Math.floor((left + up) / 2)
              : filter === 4 ? paeth(left, up, upperLeft)
                : (() => { throw new Error(`unsupported PNG filter ${filter}`); })();
      pixels[rowOffset + x] = (source + predictor) & 0xff;
    }
  }
  const rgba = Buffer.alloc(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const source = index * channels;
    const target = index * 4;
    if (colorType === 0) {
      rgba[target] = pixels[source]; rgba[target + 1] = pixels[source]; rgba[target + 2] = pixels[source]; rgba[target + 3] = 255;
    } else if (colorType === 2) {
      rgba[target] = pixels[source]; rgba[target + 1] = pixels[source + 1]; rgba[target + 2] = pixels[source + 2]; rgba[target + 3] = 255;
    } else if (colorType === 4) {
      rgba[target] = pixels[source]; rgba[target + 1] = pixels[source]; rgba[target + 2] = pixels[source]; rgba[target + 3] = pixels[source + 1];
    } else {
      rgba[target] = pixels[source]; rgba[target + 1] = pixels[source + 1]; rgba[target + 2] = pixels[source + 2]; rgba[target + 3] = pixels[source + 3];
    }
  }
  return { width, height, rgba };
}

export function comparePngFiles(expectedFile, actualFile, channelTolerance = 8) {
  const expected = decodePng(expectedFile);
  const actual = decodePng(actualFile);
  const sameCanvas = expected.width === actual.width && expected.height === actual.height;
  if (!sameCanvas) return { sameCanvas: false, pixelDiffRatio: 1, meanChannelDelta: 255 };
  let changedPixels = 0;
  let totalDelta = 0;
  const pixelCount = expected.width * expected.height;
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    let changed = false;
    for (let channel = 0; channel < 4; channel += 1) {
      const delta = Math.abs(expected.rgba[pixel * 4 + channel] - actual.rgba[pixel * 4 + channel]);
      totalDelta += delta;
      if (delta > channelTolerance) changed = true;
    }
    if (changed) changedPixels += 1;
  }
  return {
    sameCanvas: true,
    pixelDiffRatio: changedPixels / pixelCount,
    meanChannelDelta: totalDelta / (pixelCount * 4),
  };
}

// Area-average the image down to a fixed grid. Every source pixel lands in
// exactly one cell, so this is a box filter: cheap, and it averages away the
// per-pixel noise (antialiasing, hinting, 1px rounding) that two different
// rendering stacks will always disagree about, while preserving where content
// actually sits on the canvas.
function toGrid({ width, height, rgba }, columns, rows) {
  const cells = new Float64Array(columns * rows * 4);
  const counts = new Float64Array(columns * rows);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(rows - 1, Math.floor((y * rows) / height));
    for (let x = 0; x < width; x += 1) {
      const column = Math.min(columns - 1, Math.floor((x * columns) / width));
      const cell = (row * columns + column) * 4;
      const pixel = (y * width + x) * 4;
      cells[cell] += rgba[pixel];
      cells[cell + 1] += rgba[pixel + 1];
      cells[cell + 2] += rgba[pixel + 2];
      cells[cell + 3] += rgba[pixel + 3];
      counts[row * columns + column] += 1;
    }
  }
  for (let cell = 0; cell < columns * rows; cell += 1) {
    const count = counts[cell] || 1;
    for (let channel = 0; channel < 4; channel += 1) cells[cell * 4 + channel] /= count;
  }
  return cells;
}

// Resolution-independent comparison, for pairs that cannot share a canvas —
// iOS and Android screenshots come off devices with different pixel dimensions,
// so comparePngFiles would report "different canvas, 100% differs" for every
// pair and say nothing about the rendering. Normalizing both sides to the same
// grid asks the question that is actually meaningful across platforms: is the
// same content in the same place, in the same colors?
//
// Aspect ratio is reported rather than corrected. Normalizing stretches each
// image to the grid, so comparing two different shapes silently compares
// distorted content; the caller needs to know when that is happening.
//
// One constraint: each cell needs enough source pixels to average over. At
// screenshot scale this is never close — a 1080x2400 capture gives 45x50 pixels
// per cell, and an identical scene at 1206x2622 compares byte-for-equal. Below
// roughly ten pixels per cell, quantization at a content edge lands in
// different cells on each side and reads as a difference that is not there.
export function comparePngGrid(fileA, fileB, { columns = 24, rows = 48, channelTolerance = 12 } = {}) {
  const a = decodePng(fileA);
  const b = decodePng(fileB);
  const gridA = toGrid(a, columns, rows);
  const gridB = toGrid(b, columns, rows);

  let changedCells = 0;
  let totalDelta = 0;
  const bandDeltas = new Array(rows).fill(0);
  for (let cell = 0; cell < columns * rows; cell += 1) {
    let changed = false;
    let cellDelta = 0;
    for (let channel = 0; channel < 4; channel += 1) {
      const delta = Math.abs(gridA[cell * 4 + channel] - gridB[cell * 4 + channel]);
      cellDelta += delta;
      if (delta > channelTolerance) changed = true;
    }
    totalDelta += cellDelta;
    bandDeltas[Math.floor(cell / columns)] += cellDelta / 4;
    if (changed) changedCells += 1;
  }

  const aspectA = a.width / a.height;
  const aspectB = b.width / b.height;
  // Rank horizontal bands so the report can point at *where* the two differ —
  // a truncated or shifted screen shows up as a few very hot bands rather than
  // an evenly raised number.
  const bands = bandDeltas
    .map((delta, row) => ({
      row,
      meanChannelDelta: delta / columns,
      fromTop: row / rows,
      toTop: (row + 1) / rows,
    }))
    .sort((left, right) => right.meanChannelDelta - left.meanChannelDelta);

  return {
    columns,
    rows,
    sizeA: { width: a.width, height: a.height },
    sizeB: { width: b.width, height: b.height },
    aspectA,
    aspectB,
    aspectDelta: Math.abs(aspectA - aspectB) / Math.max(aspectA, aspectB),
    cellDiffRatio: changedCells / (columns * rows),
    meanChannelDelta: totalDelta / (columns * rows * 4),
    worstBands: bands.slice(0, 3),
  };
}
