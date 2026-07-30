// Text template interpolation: `value: "Status: {status}"`.
//
// A template mixes literal text with `{binding}` placeholders so a single text
// node can render literals and state together. Braces are escaped by doubling
// (`{{` and `}}`), which keeps the grammar closed: every unmatched brace is a
// diagnostic rather than a silently-accepted literal.
//
// Bindings use the same grammar as the `bind` field (`textBinding` in the
// schema): a scalar state/prop name, or `item.field` inside a list itemTemplate.

const BINDING = /^(item\.)?[a-z][A-Za-z0-9]*$/;

// Returns { segments, errors }. Segments are consumed by the renderers;
// `errors` is non-empty only for malformed templates, which validation reports
// before any renderer runs.
export function parseTextTemplate(value) {
  const source = String(value ?? '');
  const segments = [];
  const errors = [];
  let literal = '';
  let index = 0;

  const flush = () => {
    if (literal) segments.push({ literal });
    literal = '';
  };

  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];

    if (char === '{' && next === '{') { literal += '{'; index += 2; continue; }
    if (char === '}' && next === '}') { literal += '}'; index += 2; continue; }

    if (char === '}') {
      errors.push('unescaped "}" in text value; write "}}" for a literal brace');
      index += 1;
      continue;
    }

    if (char === '{') {
      const end = source.indexOf('}', index + 1);
      if (end === -1) {
        errors.push('unterminated "{" in text value; write "{{" for a literal brace');
        index += 1;
        continue;
      }
      const binding = source.slice(index + 1, end);
      if (!binding) {
        errors.push('empty "{}" placeholder in text value');
      } else if (!BINDING.test(binding)) {
        errors.push(`invalid placeholder "{${binding}}" in text value; expected a state/prop name or "item.field"`);
      } else {
        flush();
        segments.push({ binding });
      }
      index = end + 1;
      continue;
    }

    literal += char;
    index += 1;
  }

  flush();
  return { segments, errors };
}

// Placeholder names in source order, for semantic validation.
export function templateBindings(value) {
  return parseTextTemplate(value).segments.filter(s => s.binding).map(s => s.binding);
}

export function templateProblems(value) {
  return parseTextTemplate(value).errors;
}

// True when the template is a single literal with no placeholders, letting the
// renderers keep emitting a plain string literal for the common case.
export function isPlainLiteral(value) {
  return !parseTextTemplate(value).segments.some(segment => segment.binding);
}
