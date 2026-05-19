import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTurndownForTest,
  htmlToArticleMarkdown,
  convertHtmlToMarkdown,
  EmptyArticleError,
} from '../src/convert.mjs';

const wrap = (inner, opts = {}) => {
  const title = opts.title ?? 'Doc';
  return `<!doctype html><html><head><title>${title}</title></head><body><article>${inner}</article></body></html>`;
};

test('mark タグはインラインコードに変換される', () => {
  const s = buildTurndownForTest({ url: 'https://example.com/' });
  const md = s.turndown('<p>before <mark>marked</mark> after</p>');
  assert.match(md, /`marked`/);
});

test('heading 内の anchor はリンクが剥がされ heading として残る', () => {
  const s = buildTurndownForTest({ url: 'https://example.com/' });
  const md = s.turndown('<h2><a href="#x">Sub Heading</a></h2>');
  assert.match(md, /^#{1,6}\s+Sub Heading\s*$/m);
  assert.doesNotMatch(md, /\[Sub Heading\]\(#x\)/);
});

test('language クラス付きの pre>code はフェンスに言語が付く', () => {
  const s = buildTurndownForTest({
    url: 'https://example.com/',
    autoDetectCodeLanguage: false,
  });
  const md = s.turndown(
    '<pre><code class="language-go">package main\nfunc main(){}</code></pre>'
  );
  assert.match(md, /```go\n[\s\S]*package main[\s\S]*```/);
});

test('table は Markdown 表に変換される', () => {
  const s = buildTurndownForTest({ url: 'https://example.com/' });
  const md = s.turndown(
    '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>'
  );
  assert.match(md, /\|\s*A\s*\|\s*B\s*\|/);
  assert.match(md, /\|\s*-+\s*\|\s*-+\s*\|/);
  assert.match(md, /\|\s*1\s*\|\s*2\s*\|/);
});

test('imageStyle: default は素の URL リンク', () => {
  const s = buildTurndownForTest({
    url: 'https://example.com/',
    imageStyle: 'default',
  });
  const md = s.turndown(
    '<p><img src="https://example.com/x.png" alt="alt-text"></p>'
  );
  assert.match(md, /!\[alt-text\]\(https:\/\/example\.com\/x\.png\)/);
});

test('imageStyle: noImage は画像を出さない', () => {
  const s = buildTurndownForTest({
    url: 'https://example.com/',
    imageStyle: 'noImage',
  });
  const md = s.turndown(
    '<p><img src="https://example.com/x.png" alt="alt-text"></p>'
  );
  assert.doesNotMatch(md, /alt-text/);
  assert.doesNotMatch(md, /x\.png/);
});

test('imageStyle: obsidian は ![[...]] 形式', () => {
  const s = buildTurndownForTest({
    url: 'https://example.com/',
    imageStyle: 'obsidian',
  });
  const md = s.turndown(
    '<p><img src="https://example.com/x.png" alt="alt-text"></p>'
  );
  assert.match(md, /!\[\[https:\/\/example\.com\/x\.png\]\]/);
});

test('display MathML は $$...$$ にされる', () => {
  const s = buildTurndownForTest({ url: 'https://example.com/' });
  const md = s.turndown(
    '<math display="block">\n  <mrow>\n    <mi>x</mi>\n    <mo>=</mo>\n    <mn>1</mn>\n  </mrow>\n</math>'
  );
  assert.match(md, /\$\$[\s\S]*x[\s\S]*=[\s\S]*1[\s\S]*\$\$/);
});

test('inline MathML は $...$ にされる', () => {
  const s = buildTurndownForTest({ url: 'https://example.com/' });
  const md = s.turndown(
    '<p>inline <math><mi>y</mi><mo>+</mo><mn>2</mn></math> embedded</p>'
  );
  assert.match(md, /\$[^$\n]*y[^$\n]*\+[^$\n]*2[^$\n]*\$/);
});

test('msup は base/exponent が空にならない', () => {
  const s = buildTurndownForTest({ url: 'https://example.com/' });
  const md = s.turndown(
    '<math>\n  <msup>\n    <mi>x</mi>\n    <mn>2</mn>\n  </msup>\n</math>'
  );
  assert.match(md, /\$\{x\}\^\{2\}\$/);
});

test('htmlToArticleMarkdown は記事抽出失敗時 body=null を返す', () => {
  const html = '<html><head><title>x</title></head><body></body></html>';
  const { body } = htmlToArticleMarkdown(html, { url: 'https://example.com/' });
  assert.equal(body, null);
});

test('convertHtmlToMarkdown は記事抽出失敗時 EmptyArticleError を投げる', () => {
  const html = '<html><head><title>x</title></head><body></body></html>';
  assert.throws(
    () => convertHtmlToMarkdown(html, { url: 'https://example.com/' }),
    (err) => err instanceof EmptyArticleError && err.code === 'EMPTY_ARTICLE'
  );
});

test('convertHtmlToMarkdown 成功時は frontmatter を含まない', () => {
  const html = wrap(
    '<p>body text long enough for readability scoring to pick up the article block with plenty of words.</p>'
  );
  const md = convertHtmlToMarkdown(html, { url: 'https://example.com/' });
  assert.doesNotMatch(md, /^---\n/);
});
