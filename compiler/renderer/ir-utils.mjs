import { pascal } from '../util.mjs';

export function screenLayout(ir) {
  return {
    safeArea: ir.layout?.safeArea ?? true,
    contentPosition: ir.layout?.contentPosition ?? 'top',
    contentWidth: ir.layout?.contentWidth ?? 'fill',
  };
}

export function listItemType(state) {
  return `${pascal(state.name)}Item`;
}

export function isItemBinding(value) {
  return typeof value === 'string' && /^item\.[a-z][A-Za-z0-9]*$/.test(value);
}

export function itemBindingField(value) {
  return value.slice('item.'.length);
}

export function isLocalIdentifier(value) {
  return typeof value === 'string' && /^[a-z][A-Za-z0-9]*$/.test(value);
}

// A navigation param value is a literal unless it names something in scope:
// `item.field` inside the list itemTemplate the action fires from, or a declared
// scalar binding on the screen that owns the action. This is the same rule
// component prop values already follow (`propLiteral` in *-components.mjs), so
// authors learn one disambiguation instead of two. The Swift and Kotlin
// interpreters in compiler/runtime/*.mjs reimplement it for Runtime Mode.
export function navigationParamValue(value, bindings) {
  if (isItemBinding(value)) return { kind: 'item', field: itemBindingField(value) };
  if (isLocalIdentifier(value) && bindings?.has(value)) return { kind: 'binding', name: value };
  return { kind: 'literal', value };
}

export function emitsGroupedRow(node, componentsByName) {
  if (node.type === 'listRow') return true;
  if (node.type !== 'component') return false;
  const component = componentsByName.get(node.name);
  return component?.body?.length === 1 && component.body[0]?.type === 'listRow';
}

export function actionsByName(actions = []) {
  return new Map(actions.map(action => [action.name, action]));
}

export function componentsByName(components = []) {
  return new Map(components.map(component => [component.component, component]));
}

export function stateBindingNames(ir) {
  return new Set((ir.state ?? []).map(state => state.name));
}

// Mutations need the whole declaration, not just the name: `append` builds a
// row from the list's declared fields and `set` needs the target's type.
export function stateDeclarations(ir) {
  return new Map((ir.state ?? []).map(state => [state.name, state]));
}

export function propBindingNames(ir) {
  return new Set((ir.props ?? []).map(prop => prop.name));
}

// Params read exactly like props once the screen is on screen, so everything
// that resolves a name against "what this screen has in scope" must see both.
export function screenBindingNames(ir) {
  return new Set([...stateBindingNames(ir), ...(ir.params ?? []).map(param => param.name)]);
}

export function actionPropNames(ir) {
  return new Set((ir.props ?? []).filter(prop => prop.type === 'action').map(prop => prop.name));
}
