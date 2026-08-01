// Locks the diagnostics for declarative state mutations. Every case mutates a
// copy of the parity fixture into something that must not compile, so a check
// that silently stops firing shows up here rather than as broken generated
// Swift/Kotlin — or worse, as a tap that quietly does nothing.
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
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'oscarui-mutations-'));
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
const projectCard = 'src/components/projectCard.ui.yaml';

const { status: cleanStatus } = validateProject({});
assert.equal(cleanStatus, 0, 'the unmutated parity fixture must validate');

// --- targets -------------------------------------------------------------

rejects(
  'a mutation targeting state nothing declares',
  { [dashboard]: replace('      - type: toggle\n        state: isEmpty', '      - type: toggle\n        state: nope') },
  /action "toggleNotice" toggle targets undeclared state "nope"/
);

rejects(
  'a mutation writing to a read-only screen param',
  {
    'src/screens/showcase.ui.yaml': replace(
      'state:\n  - name: showImage',
      'actions:\n  - name: rename\n    mutations:\n      - type: set\n        state: projectName\n        value: nope\n\nstate:\n  - name: showImage'
    ),
  },
  /action "rename" set writes to "projectName", which is a read-only screen param/
);

rejects(
  'a scalar verb aimed at a list',
  { [dashboard]: replace('      - type: toggle\n        state: isEmpty', '      - type: toggle\n        state: queue') },
  /toggle targets list state "queue"; use append\/remove\/update instead/
);

rejects(
  'a list verb aimed at a scalar',
  { [dashboard]: replace('      - type: remove\n        list: queue', '      - type: remove\n        list: release') },
  /remove targets scalar state "release"; use set\/toggle instead/
);

rejects(
  'toggle on state that is not a bool',
  { [dashboard]: replace('      - type: toggle\n        state: isEmpty', '      - type: toggle\n        state: release') },
  /toggle expects bool state but "release" is string/
);

rejects(
  'mutations on a component, which has no state of its own',
  {
    [projectCard]: replace(
      'body:\n',
      'actions:\n  - name: nudge\n    mutations:\n      - type: toggle\n        state: whatever\n\nbody:\n'
    ),
  },
  /component "ProjectCard" cannot declare mutations/
);

// --- values --------------------------------------------------------------

rejects(
  'an append missing a field the list declares',
  { [dashboard]: replace('        values:\n          label: draftName\n          done: false', '        values:\n          label: draftName') },
  /append is missing field "done" declared by list "queue"/
);

rejects(
  'an append inventing a field',
  { [dashboard]: replace('          label: draftName\n          done: false', '          label: draftName\n          done: false\n          nope: 1') },
  /append sets unknown field "nope"; list "queue" does not declare it/
);

rejects(
  'a field value literal of the wrong type',
  { [dashboard]: replace('          label: draftName\n          done: false', '          label: draftName\n          done: 3') },
  /append field "done" expects bool but got 3/
);

rejects(
  'a field value naming state of the wrong type',
  { [dashboard]: replace('          label: draftName\n          done: false', '          label: screenCount\n          done: false') },
  /append field "label" expects string but "screenCount" is int/
);

rejects(
  'a set value naming state of the wrong type',
  { [dashboard]: replace('      - type: set\n        state: draftName\n        value: ""', '      - type: set\n        state: draftName\n        value: screenCount') },
  /set "draftName" expects string but "screenCount" is int/
);

rejects(
  'item.field in an append triggered outside a list',
  { [dashboard]: replace('          label: draftName\n          done: false', '          label: item.label\n          done: false') },
  /append field "label" uses "item.label" but "addToQueue" is also triggered outside a list itemTemplate/
);

// --- row targets ---------------------------------------------------------

rejects(
  'remove on an action that never fires from a list',
  {
    [dashboard]: replace(
      '  - name: toggleNotice\n    mutations:\n      - type: toggle\n        state: isEmpty',
      '  - name: toggleNotice\n    mutations:\n      - type: remove\n        list: queue'
    ),
  },
  /remove rewrites the triggering row but "toggleNotice" is also triggered outside a list itemTemplate/
);

rejects(
  'update aimed at a different list than the one it fires from',
  { [dashboard]: replace('      - type: update\n        list: queue', '      - type: update\n        list: projects') },
  /update rewrites the triggering row but "finishQueued" is triggered from list "queue", not "projects"/
);

// --- reserved identity ---------------------------------------------------

rejects(
  'a list item field named id, which collides with the row identity',
  { [dashboard]: replace('        - name: label\n          type: string', '        - name: id\n          type: int\n        - name: label\n          type: string') },
  /state "queue" item field "id" is reserved/
);

console.log('✓ mutations reject bad targets, bad values, and rows they cannot identify');
