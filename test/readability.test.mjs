import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractArticleFromHtml } from '../src/readability.mjs';

const wrap = (inner, opts = {}) => {
  const title = opts.title ?? 'Doc';
  return `<!doctype html><html><head><title>${title}</title></head><body><article>${inner}</article></body></html>`;
};

test('extractArticleFromHtml は title を取得できる', () => {
  const html = wrap(
    '<p>article content paragraph that is long enough for readability to recognize.</p>',
    { title: 'My Awesome Title' }
  );
  const article = extractArticleFromHtml(html, 'https://example.com/');
  assert.equal(article.title, 'My Awesome Title');
  assert.ok(article.content && article.content.length > 0);
});

test('extractArticleFromHtml は空 body を empty=true で返す', () => {
  const html = '<html><head><title>x</title></head><body></body></html>';
  const article = extractArticleFromHtml(html, 'https://example.com/');
  assert.equal(article.empty, true);
});
