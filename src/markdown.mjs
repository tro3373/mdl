export function escapeMd(s) {
  return s
    .replace(/([\\`*_[\]<])/g, '\\$1')
    .replace(/^(\s*)([#>+-])/gm, '$1\\$2');
}
