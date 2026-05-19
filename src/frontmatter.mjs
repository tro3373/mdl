function yamlEscape(v) {
  return String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function buildFrontmatter({ title, source, clipped }) {
  const lines = ['---'];
  if (title) lines.push(`title: "${yamlEscape(title)}"`);
  if (source) lines.push(`source: "${yamlEscape(source)}"`);
  if (clipped) lines.push(`clipped: "${yamlEscape(clipped)}"`);
  lines.push('---', '');
  return lines.join('\n');
}
