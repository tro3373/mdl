export function mathmlNodeToTex(node) {
  if (!node) return '';
  if (node.nodeType === 3) return node.textContent;
  if (node.nodeType !== 1) return '';

  const name = node.nodeName.toLowerCase();
  const children = Array.from(node.children);
  const rec = (n) => mathmlNodeToTex(n);
  const joinChildren = (sep = '') => children.map(rec).join(sep);

  switch (name) {
    case 'math':
    case 'mrow':
    case 'mstyle':
    case 'merror':
    case 'mpadded':
    case 'mphantom':
      return joinChildren('');
    case 'mi': {
      const text = node.textContent.trim();
      if (text.length > 1) return `\\mathrm{${text}}`;
      return text;
    }
    case 'mn':
    case 'mtext':
      return node.textContent;
    case 'mo': {
      const t = node.textContent.trim();
      const opMap = {
        '×': '\\times',
        '⋅': '\\cdot',
        '−': '-',
        '·': '\\cdot',
        '≤': '\\le',
        '≥': '\\ge',
        '≠': '\\ne',
      };
      return opMap[t] ?? t;
    }
    case 'msup':
      return `{${rec(children[0])}}^{${rec(children[1])}}`;
    case 'msub':
      return `{${rec(children[0])}}_{${rec(children[1])}}`;
    case 'msubsup':
      return `{${rec(children[0])}}_{${rec(children[1])}}^{${rec(children[2])}}`;
    case 'mfrac':
      return `\\frac{${rec(children[0])}}{${rec(children[1])}}`;
    case 'msqrt':
      return `\\sqrt{${joinChildren('')}}`;
    case 'mroot':
      return `\\sqrt[${rec(children[1])}]{${rec(children[0])}}`;
    case 'mover':
      return `\\overline{${rec(children[0])}}`;
    case 'munder':
      return `\\underline{${rec(children[0])}}`;
    case 'mfenced': {
      const open = node.getAttribute('open') ?? '(';
      const close = node.getAttribute('close') ?? ')';
      const sep = node.getAttribute('separators') ?? ',';
      return `${open}${children.map(rec).join(sep)}${close}`;
    }
    default:
      return joinChildren('');
  }
}

export function isDisplayMath(node) {
  if (!node) return false;
  const display = node.getAttribute?.('display');
  if (display === 'block') return true;
  const mode = node.getAttribute?.('mathvariant');
  if (mode === 'display') return true;
  return false;
}
