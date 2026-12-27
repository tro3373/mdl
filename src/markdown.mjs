export function escapeMd(s, { atLineStart = true } = {}) {
  const inline = s.replace(/([\\`*_[\]<])/g, '\\$1');
  return atLineStart ? inline.replace(/^(\s*)([#>+-])/gm, '$1\\$2') : inline;
}

export function quoteMd(s) {
  return s
    .split('\n')
    .map((l) => (l ? `> ${l}` : '>'))
    .join('\n');
}
