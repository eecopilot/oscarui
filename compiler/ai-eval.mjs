#!/usr/bin/env node
// AI authoring eval: measure how often a model produces IR that passes
// validate + build on the first try. See tests/ai-eval/tasks.yaml.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const TOOL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE_ROOT = path.join(TOOL_ROOT, 'templates/default');
const TASKS_FILE = path.join(TOOL_ROOT, 'tests/ai-eval/tasks.yaml');
const DEFAULT_GENERATOR = 'claude -p';
const GENERATOR_TIMEOUT_MS = 300_000;

function fatal(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = { generator: process.env.OSCARUI_EVAL_GENERATOR || DEFAULT_GENERATOR, tasks: [], keep: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--generator') options.generator = argv[++index] ?? fatal('--generator requires a shell command');
    else if (value === '--task') options.tasks.push(argv[++index] ?? fatal('--task requires a task id'));
    else if (value === '--keep') options.keep = true;
    else fatal(`unknown option "${value}". Usage: node compiler/ai-eval.mjs [--generator "<shell command>"] [--task <id>]... [--keep]`);
  }
  return options;
}

function loadTasks(filter) {
  if (!fs.existsSync(TASKS_FILE)) fatal(`missing task file: ${path.relative(TOOL_ROOT, TASKS_FILE)}`);
  const tasks = parse(fs.readFileSync(TASKS_FILE, 'utf8'))?.tasks ?? [];
  for (const task of tasks) {
    if (!task.id || !task.screen || !task.prompt) fatal(`task entries need id, screen, and prompt: ${JSON.stringify(task)}`);
  }
  if (!filter.length) return tasks;
  const known = new Set(tasks.map(task => task.id));
  for (const id of filter) {
    if (!known.has(id)) fatal(`unknown task id "${id}"`);
  }
  return tasks.filter(task => filter.includes(task.id));
}

function copyDirectory(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const sourceFile = path.join(source, entry.name);
    const targetFile = path.join(target, entry.name);
    if (entry.isDirectory()) copyDirectory(sourceFile, targetFile);
    else fs.copyFileSync(sourceFile, targetFile);
  }
}

function templateFile(relative) {
  return fs.readFileSync(path.join(TEMPLATE_ROOT, relative), 'utf8').trim();
}

function buildAuthoringContext() {
  return [
    'You are authoring one screen for an OscarUI project. OscarUI compiles',
    'declarative YAML UI intent files into native SwiftUI and Jetpack Compose',
    'code. Screens live in src/screens/*.ui.yaml.',
    '',
    'Authoring rules:',
    '- Reference design token names (spacing, radius, color, typography, size roles); never write raw numeric or hex values in screens.',
    '- Text roles: title, heading, body, caption. Button roles: primary, ghost.',
    '- State types: string, int, double, bool, and list (with item fields and optional default data).',
    '- Conditional visibility uses visibleWhen: { state: <name>, equals: <value> } or notEquals.',
    '- Actions are declared per screen with a name and optional steps summarising what the hand-written native code does; navigation is declared as navigation: { type: push, screen: <ExistingScreen> } or navigation: { type: pop } to go back.',
    '- Steps come from a closed vocabulary: validate, call_api, load, persist, navigate, open_url, select, share, track, notify. Anything else is rejected. "navigate" means this action\'s own navigation edge, so it may not appear without one and must be the last step; an action with a navigation edge that declares steps at all must list it.',
    '- Navigation may only target screens that already exist in the project.',
    '- A screen may declare params (read-only scalars supplied by the push edge that opens it). Every push to that screen must pass exactly the declared params. A param value is a literal unless it names something in scope: item.<field> for the list row that triggered the action, or a state/param name on the screen owning the action. Params are readable via bind, "{name}" interpolation, and visibleWhen, but a textField must bind to state.',
    '- Reusable components are referenced with use/component and can map props and action callbacks, including inside for loops over list state.',
    '- Do not declare entry: true; the project already has an entry screen.',
    '',
    'Design tokens (src/theme/tokens.yaml):',
    '```yaml',
    templateFile('src/theme/tokens.yaml'),
    '```',
    '',
    'Existing component (src/components/projectCard.ui.yaml):',
    '```yaml',
    templateFile('src/components/projectCard.ui.yaml'),
    '```',
    '',
    'Example screen (src/screens/login.ui.yaml):',
    '```yaml',
    templateFile('src/screens/login.ui.yaml'),
    '```',
    '',
    'Example screen (src/screens/dashboard.ui.yaml):',
    '```yaml',
    templateFile('src/screens/dashboard.ui.yaml'),
    '```',
  ].join('\n');
}

function taskPrompt(context, task) {
  return [
    context,
    '',
    '## Task',
    '',
    task.prompt.trim(),
    '',
    '## Output contract',
    '',
    `Reply with ONLY the YAML content of the new screen file. The screen name must be "${task.screen}".`,
    'No explanations, no markdown code fences, no surrounding prose. The reply is saved verbatim as the screen file.',
  ].join('\n');
}

function stripCodeFence(text) {
  const lines = text.trim().split('\n');
  if (lines[0]?.startsWith('```') && lines.at(-1)?.startsWith('```')) {
    return lines.slice(1, -1).join('\n').trim();
  }
  return text.trim();
}

function runGenerator(generator, prompt) {
  const result = spawnSync('sh', ['-lc', generator], {
    input: prompt,
    encoding: 'utf8',
    timeout: GENERATOR_TIMEOUT_MS,
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.error) return { ok: false, problem: `generator failed to start: ${result.error.message}` };
  if (result.status !== 0) return { ok: false, problem: `generator exited with status ${result.status}: ${String(result.stderr ?? '').trim().slice(0, 400)}` };
  const output = stripCodeFence(String(result.stdout ?? ''));
  if (!output) return { ok: false, problem: 'generator returned empty output' };
  return { ok: true, output };
}

function runAic(projectRoot, args) {
  const result = spawnSync(process.execPath, [path.join(TOOL_ROOT, 'compiler/aic.mjs'), ...args], {
    cwd: projectRoot,
    encoding: 'utf8',
    env: { ...process.env, OSCARUI_PROJECT_ROOT: projectRoot },
  });
  return { ok: result.status === 0, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function validationProblems(stdout) {
  try {
    const parsed = JSON.parse(stdout);
    return (parsed.diagnostics ?? []).map(diagnostic =>
      [diagnostic.file, diagnostic.path, diagnostic.message].filter(Boolean).join(': ') + (diagnostic.code ? ` [${diagnostic.code}]` : ''));
  } catch {
    return [stdout.trim() || 'validate produced no diagnostics output'];
  }
}

function runTask(task, options, context) {
  const evalRoot = fs.mkdtempSync(path.join(os.tmpdir(), `oscarui-ai-eval-${task.id}-`));
  const result = { id: task.id, screen: task.screen, prompt: task.prompt.trim(), ok: false, validateOk: false, buildOk: false, problems: [], yaml: '' };

  try {
    copyDirectory(path.join(TEMPLATE_ROOT, 'src'), path.join(evalRoot, 'src'));
    copyDirectory(path.join(TOOL_ROOT, 'schema'), path.join(evalRoot, 'schema'));

    const generated = runGenerator(options.generator, taskPrompt(context, task));
    if (!generated.ok) {
      result.problems.push(generated.problem);
      return result;
    }
    result.yaml = generated.output;
    fs.writeFileSync(path.join(evalRoot, `src/screens/${task.id}.ui.yaml`), `${generated.output}\n`);

    const validate = runAic(evalRoot, ['validate', '--json']);
    result.validateOk = validate.ok;
    if (!validate.ok) {
      result.problems.push(...validationProblems(validate.stdout));
      return result;
    }

    const build = runAic(evalRoot, ['build']);
    result.buildOk = build.ok;
    if (!build.ok) {
      result.problems.push(build.stderr.trim() || build.stdout.trim() || 'build failed without output');
      return result;
    }

    result.ok = true;
    return result;
  } finally {
    if (options.keep) console.log(`  kept eval project: ${evalRoot}`);
    else fs.rmSync(evalRoot, { recursive: true, force: true });
  }
}

function renderReport(results, options, startedAt) {
  const passed = results.filter(result => result.ok);
  const rate = results.length ? Math.round((passed.length / results.length) * 100) : 0;
  const lines = [
    '# OscarUI AI Authoring Eval',
    '',
    `- Generator: \`${options.generator}\``,
    `- Started: ${startedAt}`,
    `- First-try pass rate: **${passed.length}/${results.length} (${rate}%)** (pass = validate + build succeed on the first model reply)`,
    '',
    '| task | screen | validate | build | result |',
    '| --- | --- | --- | --- | --- |',
    ...results.map(result => `| ${result.id} | ${result.screen} | ${result.validateOk ? '✓' : '✗'} | ${result.ok ? '✓' : result.validateOk && !result.buildOk ? '✗' : '—'} | ${result.ok ? 'PASS' : 'FAIL'} |`),
  ];

  const failures = results.filter(result => !result.ok);
  if (failures.length) {
    lines.push('', '## Failures (counter-example material for authoring docs)');
    for (const failure of failures) {
      lines.push('', `### ${failure.id}`, '', `Task: ${failure.prompt}`, '', 'Problems:', '');
      for (const problem of failure.problems) lines.push(`- ${problem}`);
      if (failure.yaml) lines.push('', 'Model output:', '', '```yaml', failure.yaml, '```');
    }
  }

  return `${lines.join('\n')}\n`;
}

const options = parseArgs(process.argv.slice(2));
const tasks = loadTasks(options.tasks);
if (!tasks.length) fatal('no eval tasks found');
const context = buildAuthoringContext();
const startedAt = new Date().toISOString();

console.log(`AI authoring eval: ${tasks.length} task(s), generator: ${options.generator}`);
const results = [];
for (const [index, task] of tasks.entries()) {
  process.stdout.write(`→ [${index + 1}/${tasks.length}] ${task.id} ... `);
  const result = runTask(task, options, context);
  results.push(result);
  console.log(result.ok ? 'PASS' : `FAIL (${result.problems[0]?.slice(0, 120) ?? 'unknown'})`);
}

const outDir = path.join(TOOL_ROOT, '.aic');
fs.mkdirSync(outDir, { recursive: true });
const passed = results.filter(result => result.ok).length;
fs.writeFileSync(path.join(outDir, 'ai-eval.md'), renderReport(results, options, startedAt));
fs.writeFileSync(path.join(outDir, 'ai-eval.json'), `${JSON.stringify({ generator: options.generator, startedAt, total: results.length, passed, results }, null, 2)}\n`);

console.log('');
console.log(`First-try pass rate: ${passed}/${results.length}`);
console.log('→ .aic/ai-eval.md');
console.log('→ .aic/ai-eval.json');
const generatorBroken = results.length > 0 && results.every(result => !result.yaml);
if (generatorBroken) fatal('generator produced no output for any task; check the generator command');
