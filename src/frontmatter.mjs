function yamlEscape(v) {
  return String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

const FIELD_ORDER = ['title', 'source', 'author', 'posted', 'clipped'];

export function buildFrontmatter(fields) {
  const lines = ['---'];
  for (const key of FIELD_ORDER) {
    const v = fields[key];
    if (v) lines.push(`${key}: "${yamlEscape(v)}"`);
  }
  lines.push('---', '');
  return lines.join('\n');
}
