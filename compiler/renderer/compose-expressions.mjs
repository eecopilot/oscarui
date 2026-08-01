import { indent } from '../util.mjs';
import { listItemType, navigationParamValue } from './ir-utils.mjs';
import { kotlinLiteral } from './compose-state.mjs';

export function conditionExpression(condition) {
  const left = condition.state;
  const valueType = typeof condition.equals === 'boolean' || typeof condition.notEquals === 'boolean'
    ? 'bool'
    : typeof condition.equals === 'number' || typeof condition.notEquals === 'number'
      ? 'double'
      : 'string';
  if (Object.hasOwn(condition, 'equals')) return `${left} == ${kotlinLiteral(condition.equals, valueType)}`;
  if (Object.hasOwn(condition, 'notEquals')) return `${left} != ${kotlinLiteral(condition.notEquals, valueType)}`;
  return left;
}

export function applyVisibility(lines, node) {
  if (!node.visibleWhen) return lines;
  return [`if (${conditionExpression(node.visibleWhen)}) {`, ...indent(lines, 1), '}'];
}

// A value an action supplies — navigation param or mutation value — is a
// literal unless it names something in scope. Validation has already proven
// every one of them resolves and type-checks.
function scopedExpression(value, type, ctx) {
  const resolved = navigationParamValue(value, ctx?.bindings);
  if (resolved.kind === 'item') return `item.${resolved.field}`;
  if (resolved.kind === 'binding') return resolved.name;
  return kotlinLiteral(resolved.value, type);
}

// Params are handed to the navigator as a map keyed by the names the target
// screen declares; MainActivity.kt turns that into the route it registers.
function navigateCall(navigation, ctx) {
  const declared = ctx?.screens?.get(navigation.screen)?.params ?? [];
  if (!declared.length) return `navigator.navigate("${navigation.screen}")`;
  const entries = declared.map(param => `"${param.name}" to ${scopedExpression(navigation.params?.[param.name], param.type, ctx)}`);
  return `navigator.navigate("${navigation.screen}", mapOf(${entries.join(', ')}))`;
}

// Every mutation compiles to exactly one statement so the whole action still
// fits on one line when it is passed to a component as an action prop lambda.
// `remove`/`update` aim at `item`, the loop binding of the list they were
// validated to fire from. Lists are reassigned rather than edited in place so
// Compose sees a new value and recomposes.
function mutationLine(mutation, ctx) {
  const target = ctx?.states?.get(mutation.type === 'set' || mutation.type === 'toggle' ? mutation.state : mutation.list);
  switch (mutation.type) {
    case 'set':
      return `${mutation.state} = ${scopedExpression(mutation.value, target.type, ctx)}`;
    case 'toggle':
      return `${mutation.state} = !${mutation.state}`;
    case 'append': {
      const fields = target.item.fields.map(
        field => `${field.name} = ${scopedExpression(mutation.values[field.name], field.type, ctx)}`
      );
      // Reusing an id a `remove` freed would make two rows collide, so the next
      // id is always one past the highest still present.
      const nextId = `(${mutation.list}.maxOfOrNull { it.id } ?: -1) + 1`;
      return `${mutation.list} = ${mutation.list} + ${listItemType(target)}(id = ${nextId}, ${fields.join(', ')})`;
    }
    case 'remove':
      return `${mutation.list} = ${mutation.list}.filter { it.id != item.id }`;
    case 'update': {
      const fieldTypes = new Map(target.item.fields.map(field => [field.name, field.type]));
      const assignments = Object.entries(mutation.values).map(
        ([name, value]) => `${name} = ${scopedExpression(value, fieldTypes.get(name), ctx)}`
      );
      return `${mutation.list} = ${mutation.list}.map { if (it.id == item.id) it.copy(${assignments.join(', ')}) else it }`;
    }
    default:
      throw new Error(`compose: unknown mutation type ${mutation.type}`);
  }
}

// Native steps run first, then the declarative mutations in order, then the
// navigation edge — so a `navigate` sees the state the mutations just produced.
export function actionLines(action, ctx) {
  const lines = [`actions.${action.name}()`];
  for (const mutation of action.mutations ?? []) lines.push(mutationLine(mutation, ctx));
  if (action.navigation?.type === 'push') lines.push(navigateCall(action.navigation, ctx));
  if (action.navigation?.type === 'pop') lines.push('navigator.pop()');
  return lines;
}

export function actionInvocation(actionName, ctx) {
  if (ctx.actionProps?.has(actionName)) return `${actionName}()`;
  return actionLines(ctx.actions.get(actionName), ctx).join('; ');
}
