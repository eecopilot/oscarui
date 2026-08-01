export function duplicateNames(items, label) {
  const seen = new Set();
  const duplicates = new Set();
  for (const item of items ?? []) {
    if (seen.has(item.name)) duplicates.add(item.name);
    seen.add(item.name);
  }
  return [...duplicates].map(name => `duplicate ${label} name "${name}"`);
}

export function duplicateFieldNames(fields, label) {
  const seen = new Set();
  const duplicates = new Set();
  for (const field of fields ?? []) {
    if (seen.has(field.name)) duplicates.add(field.name);
    seen.add(field.name);
  }
  return [...duplicates].map(name => `duplicate ${label} field name "${name}"`);
}

// Both renderers give every list row a synthetic `id` (the SwiftUI Identifiable
// key, and what remove/update match the triggering row on), so a declared field
// of that name would collide with it in the generated code.
export function reservedFieldNames(fields, label) {
  return (fields ?? [])
    .filter(field => field.name === 'id')
    .map(() => `${label} field "id" is reserved: renderers use it as the row identity`);
}
