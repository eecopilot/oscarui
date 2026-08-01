import { camel, indent } from '../util.mjs';
import { listItemType, navigationParamValue } from './ir-utils.mjs';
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

// A value an action supplies — navigation param or mutation value — is a
// literal unless it names something in scope. Validation has already proven
// every one of them resolves and type-checks.
function scopedExpression(value, type, ctx) {
  const resolved = navigationParamValue(value, ctx?.bindings);
  if (resolved.kind === 'item') return `item.${resolved.field}`;
  if (resolved.kind === 'binding') return resolved.name;
  return swiftLiteral(resolved.value, type);
}

// Params travel as the route's associated values, so the enum case is built in
// the order the target screen declares them. Validation has already proven every
// declared param is present and resolvable.
function routeExpression(navigation, ctx) {
  const route = `.${camel(navigation.screen)}`;
  const declared = ctx?.screens?.get(navigation.screen)?.params ?? [];
  if (!declared.length) return route;
  const args = declared.map(param => `${param.name}: ${scopedExpression(navigation.params?.[param.name], param.type, ctx)}`);
  return `${route}(${args.join(', ')})`;
}

// Every mutation compiles to exactly one statement so the whole action still
// fits on one line when it is passed to a component as an action prop closure.
// `remove`/`update` aim at `item`, the ForEach binding of the list they were
// validated to fire from.
function mutationLine(mutation, ctx) {
  const target = ctx?.states?.get(mutation.type === 'set' || mutation.type === 'toggle' ? mutation.state : mutation.list);
  switch (mutation.type) {
    case 'set':
      return `${mutation.state} = ${scopedExpression(mutation.value, target.type, ctx)}`;
    case 'toggle':
      return `${mutation.state}.toggle()`;
    case 'append': {
      const fields = target.item.fields.map(
        field => `${field.name}: ${scopedExpression(mutation.values[field.name], field.type, ctx)}`
      );
      // Reusing an id a `remove` freed would make two rows collide, so the next
      // id is always one past the highest still present.
      const nextId = `(${mutation.list}.map(\\.id).max() ?? -1) + 1`;
      return `${mutation.list}.append(${listItemType(target)}(id: ${nextId}, ${fields.join(', ')}))`;
    }
    case 'remove':
      return `${mutation.list}.removeAll { $0.id == item.id }`;
    case 'update': {
      const fieldTypes = new Map(target.item.fields.map(field => [field.name, field.type]));
      const assignments = Object.entries(mutation.values).map(
        ([name, value]) => `${mutation.list}[index].${name} = ${scopedExpression(value, fieldTypes.get(name), ctx)}`
      );
      return `if let index = ${mutation.list}.firstIndex(where: { $0.id == item.id }) { ${assignments.join('; ')} }`;
    }
    default:
      throw new Error(`swiftui: unknown mutation type ${mutation.type}`);
  }
}

// Native steps run first, then the declarative mutations in order, then the
// navigation edge — so a `push` sees the state the mutations just produced.
export function actionLines(action, ctx) {
  const lines = [`actions.${action.name}()`];
  for (const mutation of action.mutations ?? []) lines.push(mutationLine(mutation, ctx));
  if (action.navigation?.type === 'push') lines.push(`router.push(${routeExpression(action.navigation, ctx)})`);
  if (action.navigation?.type === 'pop') lines.push('router.pop()');
  return lines;
}

export function actionInvocationLines(actionName, ctx) {
  if (ctx.actionProps?.has(actionName)) return [`${actionName}()`];
  return actionLines(ctx.actions.get(actionName), ctx);
}
