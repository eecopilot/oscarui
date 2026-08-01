// Locks the diagnostics for native `steps`. Steps drive no codegen, so a wrong
// one cannot break a build — it can only mislead whoever reads the IR next
// (increasingly a model). That makes validation the only thing holding them to
// the truth, and this file the only thing holding validation to its job.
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
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'oscarui-steps-'));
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

const login = 'src/screens/login.ui.yaml';
const loginSteps = 'steps: [validate, call_api, persist, navigate]';

const { status: cleanStatus } = validateProject({});
assert.equal(cleanStatus, 0, 'the unmutated parity fixture must validate');

// --- vocabulary ----------------------------------------------------------

// The whole point of closing the enum: a plausible-looking verb nobody defined
// is a typo, not an extension point.
rejects(
  'a verb outside the closed vocabulary',
  { [login]: replace(loginSteps, 'steps: [validate, call_api, save_token, navigate]') },
  /must be one of validate, call_api, load, persist, navigate, open_url, select, share, track, notify/
);

rejects(
  'a misspelled verb',
  { [login]: replace(loginSteps, 'steps: [validte, call_api, persist, navigate]') },
  /must be one of validate, /
);

rejects(
  'the same verb listed twice',
  { [login]: replace(loginSteps, 'steps: [validate, validate, call_api, persist, navigate]') },
  /action "login" repeats step "validate"/
);

// --- steps versus the navigation edge ------------------------------------

// `navigate` names the IR navigation edge specifically, so claiming it without
// one is the exact lie this check exists to catch — the repo's own login
// template shipped with it on `forgotPassword` until this landed.
rejects(
  'a navigate step on an action that goes nowhere',
  { [login]: replace('  - name: forgotPassword\n', '  - name: forgotPassword\n    steps: [navigate]\n') },
  /action "forgotPassword" declares a "navigate" step but has no navigation edge/
);

rejects(
  'a push edge that the steps do not mention',
  { [login]: replace(loginSteps, 'steps: [validate, call_api, persist]') },
  /action "login" has a push navigation edge but its steps do not list "navigate"/
);

// Native call first, navigation edge last — a summary that puts them in the
// other order describes something the renderers never emit.
rejects(
  'navigate listed before the native work it follows',
  { [login]: replace(loginSteps, 'steps: [validate, navigate, call_api, persist]') },
  /action "login" runs its navigation edge last, so "navigate" must be the last step/
);

// --- silence is still allowed --------------------------------------------

// Omitting `steps` claims nothing, so it stays legal even next to an edge;
// only a summary that exists has to be complete.
const { status: silentStatus } = validateProject({
  [login]: replace(`    ${loginSteps}\n`, ''),
});
assert.equal(silentStatus, 0, 'an action may omit steps entirely, navigation edge or not');

console.log('✓ steps reject unknown verbs, repeats, and summaries that contradict the navigation edge');
