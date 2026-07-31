import { camel, indent } from '../util.mjs';
import { navigationParamValue } from './ir-utils.mjs';
import { swiftLiteral } from './swift-state.mjs';

export function conditionExpression(condition) {
  const left = condition.state;
  if (Object.hasOwn(condition, 'equals')) {
    const type = typeof condition.equals === 'boolean' ? 'bool' : typeof condition.equals === 'number' ? 'double' : 'string';
    return `${left} == ${swiftLiteral(condition.equals, type)}`;
  }
  if (Object.hasOwn(condition, 'notEquals')) {
    const type = typeof condition.notEquals === 'boolean' ? 'bool' : typeof condition.notEquals === 'number' ? 'double' : 'string';
    return `${left} != ${swiftLiteral(condition.notEquals, type)}`;
  }
  return left;
}

export function applyVisibility(lines, node) {
  if (!node.visibleWhen) return lines;
  return [`if ${conditionExpression(node.visibleWhen)} {`, ...indent(lines, 1), '}'];
}

// Params travel as the route's associated values, so the enum case is built in
// the order the target screen declares them. Validation has already proven every
// declared param is present and resolvable.
function paramExpression(value, type, ctx) {
  const resolved = navigationParamValue(value, ctx?.bindings);
  if (resolved.kind === 'item') return `item.${resolved.field}`;
  if (resolved.kind === 'binding') return resolved.name;
  return swiftLiteral(resolved.value, type);
}

function routeExpression(navigation, ctx) {
  const route = `.${camel(navigation.screen)}`;
  const declared = ctx?.screens?.get(navigation.screen)?.params ?? [];
  if (!declared.length) return route;
  const args = declared.map(param => `${param.name}: ${paramExpression(navigation.params?.[param.name], param.type, ctx)}`);
  return `${route}(${args.join(', ')})`;
}

export function actionLines(action, ctx) {
  const lines = [`actions.${action.name}()`];
  if (action.navigation?.type === 'push') lines.push(`router.push(${routeExpression(action.navigation, ctx)})`);
  if (action.navigation?.type === 'pop') lines.push('router.pop()');
  return lines;
}

export function actionInvocationLines(actionName, ctx) {
  if (ctx.actionProps?.has(actionName)) return [`${actionName}()`];
  return actionLines(ctx.actions.get(actionName), ctx);
}
