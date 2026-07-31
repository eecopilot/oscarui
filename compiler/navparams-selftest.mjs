// Locks the diagnostics for navigation params. Every case mutates a copy of the
// parity fixture into something that must not compile, so a check that silently
// stops firing shows up here rather than as broken generated Swift/Kotlin.
//
// `replace` asserts the text it is replacing still exists, so fixture drift
// fails loudly instead of quietly testing nothing.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(root, 'tests/fixtures/parity');

function copyDirectory(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) copyDirectory(from, to);
    else fs.copyFileSync(from, to);
  }
}

function replace(from, to) {
  return source => {
    assert.ok(source.includes(from), `fixture no longer contains ${JSON.stringify(from)}`);
    return source.replace(from, to);
  };
}

function validateProject(edits) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'oscarui-navparams-'));
  try {
    copyDirectory(fixture, temporary);
    copyDirectory(path.join(root, 'schema'), path.join(temporary, 'schema'));
    for (const [relative, mutate] of Object.entries(edits)) {
      const file = path.join(temporary, relative);
      fs.writeFileSync(file, mutate(fs.readFileSync(file, 'utf8')));
    }
    const result = spawnSync(process.execPath, [path.join(root, 'compiler/aic.mjs'), 'validate', '--json'], {
      env: { ...process.env, OSCARUI_PROJECT_ROOT: temporary },
      encoding: 'utf8',
    });
    return { status: result.status, report: JSON.parse(result.stdout) };
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

function rejects(label, edits, expected) {
  const { status, report } = validateProject(edits);
  assert.equal(status, 1, `${label}: expected validate to exit 1`);
  const messages = report.diagnostics.map(diagnostic => diagnostic.message);
  assert.ok(
    messages.some(message => expected.test(message)),
    `${label}: no diagnostic matched ${expected}\n    ${messages.join('\n    ') || '(none)'}`
  );
}

const dashboard = 'src/screens/dashboard.ui.yaml';
const showcase = 'src/screens/showcase.ui.yaml';

const { status: cleanStatus } = validateProject({});
assert.equal(cleanStatus, 0, 'the unmutated parity fixture must validate');

rejects(
  'an edge that omits a declared param',
  { [dashboard]: replace('        rank: screenCount\n', '') },
  /is missing param "rank" required by screen "Showcase"/
);

rejects(
  'an edge that invents a param',
  { [dashboard]: replace('        rank: screenCount', '        rank: screenCount\n        nope: 1') },
  /passes unknown param "nope"/
);

rejects(
  'a state reference of the wrong type',
  { [dashboard]: replace('        rank: screenCount', '        rank: release') },
  /expects int but "release" is string/
);

rejects(
  'a literal of the wrong type',
  { [dashboard]: replace('        highlighted: true', '        highlighted: 3') },
  /expects bool but got 3/
);

rejects(
  'item.field on an action triggered outside a list',
  { [dashboard]: replace('        projectName: release', '        projectName: item.name') },
  /is also triggered outside a list itemTemplate/
);

rejects(
  'item.field naming a field the list does not declare',
  { [dashboard]: replace('        projectName: item.name', '        projectName: item.missing') },
  /references unknown field "missing" on list "projects"/
);

rejects(
  'item.field of the wrong type',
  { [dashboard]: replace('        rank: item.order', '        rank: item.name') },
  /expects int but "item.name" on list "projects" is string/
);

rejects(
  'params on the entry screen, which nothing can navigate to',
  {
    'src/screens/login.ui.yaml': replace(
      'state:\n',
      'params:\n  - name: token\n    type: string\n\nstate:\n'
    ),
  },
  /entry screen "Login" cannot declare params/
);

rejects(
  'a param that shadows state',
  { [showcase]: replace('  - name: showImage\n    type: bool', '  - name: rank\n    type: int\n  - name: showImage\n    type: bool') },
  /param "rank" collides with state of the same name/
);

rejects(
  'params on a component, which receives values as props instead',
  {
    'src/components/projectCard.ui.yaml': replace(
      'props:\n',
      'params:\n  - name: rank\n    type: int\n\nprops:\n'
    ),
  },
  /component cannot declare params/
);

rejects(
  'a textField writing to a read-only param',
  {
    [showcase]: replace(
      '      - type: text\n        role: body\n        bind: projectName',
      '      - type: textField\n        bind: projectName'
    ),
  },
  /textField binds to undeclared state "projectName"/
);

console.log('✓ navigation params reject missing, unknown, mistyped, and out-of-scope values');
