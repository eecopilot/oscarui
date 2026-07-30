// Locks the reference semantics of text interpolation. The Swift and Kotlin
// interpreters in compiler/runtime/*.mjs reimplement this parser natively, so
// this file is the contract all three must agree on.

import { parseTextTemplate, templateBindings, isPlainLiteral } from './renderer/interpolation.mjs';

const failures = [];

function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) failures.push(`${label}\n    expected ${b}\n    actual   ${a}`);
}

// Rendering a template the way the interpreters do, with a fixed resolver.
function render(value, values) {
  return parseTextTemplate(value).segments
    .map(segment => (segment.binding ? String(values[segment.binding] ?? '') : segment.literal))
    .join('');
}

const values = { status: 'open', count: 3, done: true, 'item.name': 'Oat milk' };

check('plain literal is untouched', render('Hello world', values), 'Hello world');
check('single placeholder', render('{status}', values), 'open');
check('literal and placeholder mix', render('Status: {status}', values), 'Status: open');
check('placeholder at both ends', render('{status}/{count}', values), 'open/3');
check('int and bool render like String(x)', render('{count} {done}', values), '3 true');
check('item field binding', render('{item.name}', values), 'Oat milk');
check('escaped braces collapse', render('{{status}}', values), '{status}');
check('escaped brace beside placeholder', render('{{{status}}}', values), '{open}');
check('lone escaped braces', render('a {{ b }} c', values), 'a { b } c');
check('empty template', render('', values), '');
check('dollar stays literal in the model', render('cost $5', values), 'cost $5');

check('bindings are listed in source order', templateBindings('{a} x {b} y {a}'), ['a', 'b', 'a']);
check('escaped braces contribute no bindings', templateBindings('{{a}}'), []);
check('plain literal detection', [isPlainLiteral('a {{b}} c'), isPlainLiteral('a {b} c')], [true, false]);

check('unterminated brace is an error', parseTextTemplate('a { b').errors.length, 1);
check('stray closing brace is an error', parseTextTemplate('a } b').errors.length, 1);
check('empty placeholder is an error', parseTextTemplate('a {} b').errors.length, 1);
check('invalid placeholder name is an error', parseTextTemplate('{Bad}').errors.length, 1);
check('valid template has no errors', parseTextTemplate('{status} {{x}} plain').errors, []);

if (failures.length) {
  console.error(`✗ ${failures.length} interpolation contract failure(s):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('✓ text interpolation parses, renders, and rejects malformed braces as specified');
