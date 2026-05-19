import TurndownService from 'turndown';
import * as gfm from 'turndown-plugin-gfm';
import hljs from 'highlight.js';
import { mathmlNodeToTex, isDisplayMath } from './mathml.mjs';
import { extractArticleFromHtml } from './readability.mjs';

const DEFAULT_TURNDOWN_OPTIONS = {
  headingStyle: 'atx',
  hr: '---',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
  fence: '```',
  emDelimiter: '*',
  strongDelimiter: '**',
  linkStyle: 'inlined',
  linkReferenceStyle: 'full',
};

export const VALID_IMAGE_STYLES = new Set([
  'default',
  'obsidian',
  'obsidian-nofolder',
  'base64',
  'noImage',
]);

export function normalizeOptions(opts = {}) {
  const imageStyle = VALID_IMAGE_STYLES.has(opts.imageStyle)
    ? opts.imageStyle
    : 'default';
  return {
    url: opts.url || 'about:blank',
    imageStyle,
    autoDetectCodeLanguage: opts.autoDetectCodeLanguage !== false,
  };
}

function repeat(ch, n) {
  return Array(n + 1).join(ch);
}

function detectCodeLanguage(node, code, autoDetect) {
  const classTokens = (node.className || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  for (const token of classTokens) {
    if (token.startsWith('language-')) return token.slice(9);
    if (token.startsWith('lang-')) return token.slice(5);
    if (token.startsWith('source-')) return token.slice(7);
  }

  for (const token of classTokens) {
    if (hljs.getLanguage(token)) return token;
  }

  if (!autoDetect || !code.trim()) return '';

  try {
    const detected = hljs.highlightAuto(code);
    if (detected?.language && detected.relevance >= 5) {
      return detected.language;
    }
  } catch {
    /* ignore */
  }
  return '';
}

function extractCodeText(node) {
  const cloned = node.cloneNode(true);
  cloned.querySelectorAll('br-keep, br').forEach((br) => {
    const nl = node.ownerDocument.createTextNode('\n');
    br.parentNode?.replaceChild(nl, br);
  });
  return cloned.textContent || '';
}

function convertToFencedCodeBlock(node, opts) {
  const code = extractCodeText(node).replace(/\s+$/, '');
  const language = detectCodeLanguage(node, code, opts.autoDetectCodeLanguage);

  const fenceChar = '`';
  let fenceSize = 3;
  const fenceRegex = /^`{3,}/gm;
  let match;
  while ((match = fenceRegex.exec(code))) {
    if (match[0].length >= fenceSize) fenceSize = match[0].length + 1;
  }
  const fence = repeat(fenceChar, fenceSize);

  return `\n\n${fence}${language}\n${code}\n${fence}\n\n`;
}

function cleanAttribute(value) {
  return value ? value.replace(/(\n+\s*)+/g, ' ').trim() : '';
}

function buildCellTurndown(opts) {
  const s = new TurndownService(DEFAULT_TURNDOWN_OPTIONS);
  s.escape = (x) => x;
  s.addRule('tableBr', { filter: 'br', replacement: () => '<br>' });
  s.addRule('mark', { filter: ['mark'], replacement: (c) => '`' + c + '`' });
  if (opts.imageStyle === 'noImage') {
    s.addRule('images', {
      filter: (n) => n.nodeName === 'IMG',
      replacement: () => '',
    });
  }
  return s;
}

export function buildTurndown(opts) {
  const service = new TurndownService(DEFAULT_TURNDOWN_OPTIONS);
  service.escape = (s) => s;
  service.use([gfm.highlightedCodeBlock, gfm.strikethrough, gfm.taskListItems]);
  service.keep(['iframe', 'sub', 'sup', 'u', 'ins', 'del', 'small', 'big']);
  const cellService = buildCellTurndown(opts);

  service.addRule('mark', {
    filter: ['mark'],
    replacement(content) {
      return '`' + content + '`';
    },
  });

  service.addRule('headingLinks', {
    filter(node) {
      if (node.nodeName !== 'A') return false;
      if (Array.from(node.children).some((child) => /^H[1-6]$/.test(child.nodeName))) return true;
      if (node.parentNode && /^H[1-6]$/.test(node.parentNode.nodeName)) return true;
      return false;
    },
    replacement(content) {
      return content;
    },
  });

  service.addRule('mathml', {
    filter(node) {
      return String(node.nodeName).toLowerCase() === 'math';
    },
    replacement(content, node) {
      const tex = mathmlNodeToTex(node).trim();
      if (!tex) return content;
      if (isDisplayMath(node)) return `\n\n$$\n${tex}\n$$\n\n`;
      return `$${tex}$`;
    },
  });

  service.addRule('fencedCodeBlock', {
    filter(node) {
      return node.nodeName === 'PRE' && node.firstChild && node.firstChild.nodeName === 'CODE';
    },
    replacement(content, node) {
      const codeNode = node.querySelector('code');
      return convertToFencedCodeBlock(codeNode || node, opts);
    },
  });

  service.addRule('preBlock', {
    filter(node) {
      return node.nodeName === 'PRE' && !(node.firstChild && node.firstChild.nodeName === 'CODE');
    },
    replacement(content, node) {
      return convertToFencedCodeBlock(node, opts);
    },
  });

  service.addRule('images', {
    filter(node) {
      return node.nodeName === 'IMG' && !!node.getAttribute('src');
    },
    replacement(content, node) {
      if (opts.imageStyle === 'noImage') return '';

      const src = node.getAttribute('src');
      const alt = cleanAttribute(node.getAttribute('alt'));
      const title = cleanAttribute(node.getAttribute('title'));
      const titlePart = title ? ` "${title}"` : '';

      if (opts.imageStyle === 'obsidian' || opts.imageStyle === 'obsidian-nofolder') {
        return `![[${src}]]`;
      }
      if (opts.imageStyle === 'base64') {
        return `![${alt}](${src}${titlePart})`;
      }
      return src ? `![${alt}](${src}${titlePart})` : '';
    },
  });

  service.addRule('customTables', {
    filter: 'table',
    replacement(content, node) {
      const trs = Array.from(node.querySelectorAll('tr'));
      if (trs.length === 0) return '';

      const rows = trs.map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((cell) =>
          cellService.turndown(cell.innerHTML).trim().replace(/\n+/g, '<br>')
        )
      );

      const cols = Math.max(...rows.map((r) => r.length));
      const norm = rows.map((r) => {
        const filled = r.slice();
        while (filled.length < cols) filled.push('');
        return filled;
      });

      let md = '\n\n';
      md += '| ' + norm[0].join(' | ') + ' |\n';
      md += '| ' + norm[0].map(() => '---').join(' | ') + ' |\n';
      for (let i = 1; i < norm.length; i++) {
        md += '| ' + norm[i].join(' | ') + ' |\n';
      }
      md += '\n';
      return md;
    },
  });

  return service;
}

export class EmptyArticleError extends Error {
  constructor(msg = 'Readability failed to extract article content') {
    super(msg);
    this.code = 'EMPTY_ARTICLE';
  }
}

export function htmlToArticleMarkdown(html, opts = {}) {
  const o = normalizeOptions(opts);
  const article = extractArticleFromHtml(html, o.url);
  if (article.empty) return { article, body: null };
  const service = buildTurndown(o);
  const body = service.turndown(article.content).trim() + '\n';
  return { article, body };
}

export function convertHtmlToMarkdown(html, opts = {}) {
  const { article, body } = htmlToArticleMarkdown(html, opts);
  if (!body) throw new EmptyArticleError();
  return body;
}

export function buildTurndownForTest(opts = {}) {
  return buildTurndown(normalizeOptions(opts));
}
