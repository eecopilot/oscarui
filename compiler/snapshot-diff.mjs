// iOS↔Android snapshot comparison. The two platforms screenshot at different
// pixel dimensions (1206x2622 against 1080x2400 on the current devices), so the
// exact-pixel path in comparePngFiles cannot be used here: it would report
// "different canvas, 100% differs" for every pair and say nothing at all about
// the rendering. comparePngGrid normalizes both sides onto one grid instead and
// asks the question that survives a resolution change — is the same content in
// the same place, in the same colors?
//
// This does not gate. Native platforms are supposed to look different (Material
// buttons are not Cupertino buttons, the status bars share nothing), so there is
// no threshold that separates "expected platform difference" from "bug". The
// report's job is to put a number on the difference and point at the bands
// worth looking at, which is strictly more than the canvas size and PNG byte
// count it used to print.

import fs from 'node:fs';
import path from 'node:path';
import { comparePngGrid } from './png-diff.mjs';

// Normalizing stretches each image onto the grid, so comparing two very
// different shapes silently compares distorted content. Warn instead of hiding
// it; below this the aspect difference is swamped by the cell size anyway.
const ASPECT_WARNING = 0.05;

function formatBand(band) {
  const from = Math.round(band.fromTop * 100);
  const to = Math.round(band.toTop * 100);
  return `${from}–${to}% from top (mean channel delta ${band.meanChannelDelta.toFixed(1)})`;
}

export function diffSnapshots(root, screens, variant = 'compile') {
  const outDir = path.join(root, '.aic/snapshots');
  const reports = [];

  for (const { ir } of screens) {
    const iosFile = path.join(outDir, `${ir.screen}.${variant}.ios.png`);
    const androidFile = path.join(outDir, `${ir.screen}.${variant}.android.png`);
    if (!fs.existsSync(iosFile) || !fs.existsSync(androidFile)) continue;
    reports.push({
      screen: ir.screen,
      iosFile,
      androidFile,
      ...comparePngGrid(iosFile, androidFile),
    });
  }

  const lines = ['# OscarUI Cross-Platform Snapshot Diff', ''];
  if (!reports.length) {
    lines.push('No matching iOS/Android snapshot pairs found.', '');
  } else {
    lines.push(
      `Both sides are area-averaged onto a ${reports[0].columns}x${reports[0].rows} grid before comparing, so the`,
      'result does not depend on the two devices having the same pixel dimensions.',
      'Platform differences are expected here — this reports them, it does not fail on them.',
      ''
    );
  }

  for (const report of reports) {
    lines.push(`## ${report.screen}`, '');
    lines.push(`- iOS: ${report.sizeA.width}x${report.sizeA.height} (aspect ${report.aspectA.toFixed(4)})`);
    lines.push(`- Android: ${report.sizeB.width}x${report.sizeB.height} (aspect ${report.aspectB.toFixed(4)})`);
    lines.push(`- Aspect delta: ${(report.aspectDelta * 100).toFixed(2)}%`);
    if (report.aspectDelta > ASPECT_WARNING) {
      lines.push(`- **Aspect ratios differ by more than ${ASPECT_WARNING * 100}%, so normalizing stretches the two images differently. Treat the numbers below as indicative only.**`);
    }
    lines.push(`- Cells differing: ${(report.cellDiffRatio * 100).toFixed(1)}%`);
    lines.push(`- Mean channel delta: ${report.meanChannelDelta.toFixed(2)}`);
    lines.push('- Bands differing most:');
    for (const band of report.worstBands) lines.push(`  - ${formatBand(band)}`);
    lines.push('');
  }

  const reportFile = path.join(outDir, 'diff.md');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(reportFile, `${lines.join('\n')}\n`);
  console.log(`→ ${path.relative(root, reportFile)}`);
  for (const report of reports) {
    console.log(`  ${report.screen}: ${(report.cellDiffRatio * 100).toFixed(1)}% of cells differ, worst band ${formatBand(report.worstBands[0])}`);
  }
  if (!reports.length) process.exitCode = 1;
  return reports;
}
