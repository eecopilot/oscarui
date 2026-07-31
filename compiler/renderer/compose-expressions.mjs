import { indent } from '../util.mjs';
import { navigationParamValue } from './ir-utils.mjs';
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

// Params are handed to the navigator as a map keyed by the names the target
// screen declares; MainActivity.kt turns that into the route it registers.
function paramExpression(value, type, ctx) {
  const resolved = navigationParamValue(value, ctx?.bindings);
  if (resolved.kind === 'item') return `item.${resolved.field}`;
  if (resolved.kind === 'binding') return resolved.name;
  return kotlinLiteral(resolved.value, type);
}

function navigateCall(navigation, ctx) {
  const declared = ctx?.screens?.get(navigation.screen)?.params ?? [];
  if (!declared.length) return `navigator.navigate("${navigation.screen}")`;
  const entries = declared.map(param => `"${param.name}" to ${paramExpression(navigation.params?.[param.name], param.type, ctx)}`);
  return `navigator.navigate("${navigation.screen}", mapOf(${entries.join(', ')}))`;
}

export function actionLines(action, ctx) {
  const lines = [`actions.${action.name}()`];
  if (action.navigation?.type === 'push') lines.push(navigateCall(action.navigation, ctx));
  if (action.navigation?.type === 'pop') lines.push('navigator.pop()');
  return lines;
}

export function actionInvocation(actionName, ctx) {
  if (ctx.actionProps?.has(actionName)) return `${actionName}()`;
  return actionLines(ctx.actions.get(actionName), ctx).join('; ');
}
