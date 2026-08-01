// Locks the cross-platform snapshot comparison. The claim being tested is
// narrow but load-bearing: the same rendering at two different resolutions must
// read as identical, and a real layout or color difference must not. Without
// the first half the report is noise on every pair (iOS and Android never
// screenshot at the same size); without the second it is a number that always
// says zero.
//
// Fixtures are generated rather than checked in, so the scenes are exact and
// the test does not depend on .aic/snapshots, which is gitignored.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { comparePngFiles, comparePngGrid } from './png-diff.mjs';
import { diffSnapshots } from './snapshot-diff.mjs';

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

// Minimal 8-bit RGBA encoder: filter 0 on every row, no interlacing — exactly
// the subset png-diff.mjs decodes.
function writePng(file, width, height, paint) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    raw[offset++] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = paint(x / width, y / height);
      raw[offset++] = r; raw[offset++] = g; raw[offset++] = b; raw[offset++] = a;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  fs.writeFileSync(file, Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]));
}

const WHITE = [255, 255, 255, 255];
const BLUE = [40, 90, 220, 255];
const RED = [220, 60, 40, 255];
const DARK = [30, 30, 30, 255];

// One logical screen: a colored header band and a dark block lower down.
const scene = (from, to, color) => (x, y) => (y >= from && y < to ? color : (y >= 0.7 && y < 0.9 ? DARK : WHITE));

// The dimensions the current devices actually capture at, for the headline
// claim, and a cheaper pair at the same order of magnitude for the rest.
const IOS = [1206, 2622];
const ANDROID = [1080, 2400];
const LARGE = [600, 1300];
const SMALL = [300, 650];

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oscarui-pngdiff-'));
const file = name => path.join(directory, name);

try {
  // --- resolution independence ---------------------------------------------

  // The reason this module exists: iOS and Android screenshot at different
  // pixel dimensions, so a comparison that needs a shared canvas is unusable.
  writePng(file('ios.png'), ...IOS, scene(0.2, 0.4, BLUE));
  writePng(file('android.png'), ...ANDROID, scene(0.2, 0.4, BLUE));

  const exact = comparePngFiles(file('ios.png'), file('android.png'));
  assert.equal(exact.sameCanvas, false);
  assert.equal(exact.pixelDiffRatio, 1, 'exact comparison must be useless across canvas sizes — that is why the grid exists');

  const acrossDevices = comparePngGrid(file('ios.png'), file('android.png'));
  assert.equal(
    acrossDevices.cellDiffRatio,
    0,
    `the same scene at the two devices' real capture sizes must read as identical, got ${acrossDevices.cellDiffRatio}`
  );
  assert.ok(acrossDevices.aspectDelta < 0.05, 'the two device aspect ratios are close enough not to warn');

  // --- differences it must still catch --------------------------------------

  writePng(file('tall.png'), ...LARGE, scene(0.2, 0.4, BLUE));
  writePng(file('shifted.png'), ...SMALL, scene(0.5, 0.7, BLUE));
  const shifted = comparePngGrid(file('tall.png'), file('shifted.png'));
  assert.ok(shifted.cellDiffRatio > 0.1, `a band moved down the screen must register, got ${shifted.cellDiffRatio}`);
  const shiftedRows = shifted.worstBands.map(band => band.fromTop);
  assert.ok(
    shiftedRows.some(from => from >= 0.2 && from < 0.4) || shiftedRows.some(from => from >= 0.5 && from < 0.7),
    `worst bands should point at where the band left or arrived, got ${JSON.stringify(shiftedRows)}`
  );

  writePng(file('recolored.png'), ...SMALL, scene(0.2, 0.4, RED));
  const recolored = comparePngGrid(file('tall.png'), file('recolored.png'));
  assert.ok(recolored.cellDiffRatio > 0.1, `a color change must register, got ${recolored.cellDiffRatio}`);
  assert.ok(
    recolored.worstBands.every(band => band.fromTop >= 0.15 && band.toTop <= 0.45),
    `only the recolored band should be hot, got ${JSON.stringify(recolored.worstBands.map(b => b.fromTop))}`
  );

  // Truncation is the failure the old metadata comparison could never see: same
  // canvas, same byte count order of magnitude, content simply missing.
  writePng(file('truncated.png'), ...SMALL, (x, y) => (y >= 0.2 && y < 0.4 ? BLUE : WHITE));
  const truncated = comparePngGrid(file('tall.png'), file('truncated.png'));
  assert.ok(truncated.cellDiffRatio > 0.1, 'missing content must register');
  assert.ok(
    truncated.worstBands.every(band => band.fromTop >= 0.7 && band.toTop <= 0.9),
    `worst bands should sit where the content went missing, got ${JSON.stringify(truncated.worstBands.map(b => b.fromTop))}`
  );

  // --- the limit of the technique, pinned rather than hidden -----------------

  // Below roughly ten source pixels per cell, a content edge quantizes into
  // different cells on each side and reads as a difference that is not there.
  // Screenshots are nowhere near this, but a caller pointing this at thumbnails
  // should know the floor exists.
  writePng(file('tiny-a.png'), 240, 520, scene(0.2, 0.4, BLUE));
  writePng(file('tiny-b.png'), 100, 216, scene(0.2, 0.4, BLUE));
  const tiny = comparePngGrid(file('tiny-a.png'), file('tiny-b.png'));
  assert.ok(
    tiny.cellDiffRatio > 0,
    'this documents the floor: at ~4 pixels per cell, identical scenes stop reading as identical'
  );
  assert.ok(tiny.cellDiffRatio < 0.15, `edge quantization should stay confined to boundary cells, got ${tiny.cellDiffRatio}`);

  // --- the report -----------------------------------------------------------

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oscarui-pngdiff-root-'));
  try {
    const snapshots = path.join(root, '.aic/snapshots');
    fs.mkdirSync(snapshots, { recursive: true });
    fs.copyFileSync(file('tall.png'), path.join(snapshots, 'Login.compile.ios.png'));
    fs.copyFileSync(file('truncated.png'), path.join(snapshots, 'Login.compile.android.png'));
    // The command narrates to stdout; the assertions read the file it wrote.
    const log = console.log;
    console.log = () => {};
    let reports;
    try { reports = diffSnapshots(root, [{ ir: { screen: 'Login' } }]); } finally { console.log = log; }
    assert.equal(reports.length, 1);
    const markdown = fs.readFileSync(path.join(snapshots, 'diff.md'), 'utf8');
    assert.match(markdown, /iOS: 600x1300/);
    assert.match(markdown, /Android: 300x650/);
    assert.match(markdown, /Cells differing: /);
    assert.match(markdown, /Bands differing most:/);
    // Bands are one grid row each, so the label is a ~2% slice inside the
    // region where the content went missing, not the whole region.
    assert.match(markdown, /- (7\d|8\d)–(7\d|8\d|90)% from top/, 'the report must name a band where the two disagree');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  console.log('✓ cross-platform snapshot diff survives a resolution change and still catches shift, color, and truncation');
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
