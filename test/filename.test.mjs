import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeTitle,
  formatTimestamp,
  extractTitleFromMarkdown,
  buildOutputPath,
} from '../src/filename.mjs';

test('sanitizeTitle は禁止文字を - に置換', () => {
  assert.equal(sanitizeTitle('a/b:c*d?e"f<g>h|i!j'), 'a-b-c-d-e-f-g-h-i-j');
});

test('sanitizeTitle は連続するハイフンを 1 つに潰す', () => {
  assert.equal(sanitizeTitle('a---b'), 'a-b');
});

test('sanitizeTitle は先頭末尾のハイフンを落とす', () => {
  assert.equal(sanitizeTitle('-abc-'), 'abc');
});

test('formatTimestamp は YYYYMMDD-HHMMSS 形式', () => {
  const ts = formatTimestamp(new Date('2026-01-02T03:04:05'));
  assert.equal(ts, '20260102-030405');
});

test('extractTitleFromMarkdown は frontmatter title を優先', () => {
  const md = '---\ntitle: "My Title"\nsource: "https://example.com/"\n---\n\n# Other Heading\n\nbody';
  assert.equal(extractTitleFromMarkdown(md), 'My_Title');
});

test('extractTitleFromMarkdown は frontmatter なしなら H1 を使う', () => {
  const md = '# Hello World\n\nbody';
  assert.equal(extractTitleFromMarkdown(md), 'Hello_World');
});

test('extractTitleFromMarkdown は title が無ければ空文字', () => {
  assert.equal(extractTitleFromMarkdown('plain body without heading'), '');
});

test('buildOutputPath は衝突時にカウンタを付与する', () => {
  const taken = new Set([
    '/tmp/20260101-000000_title.md',
    '/tmp/20260101-000000_title_1.md',
  ]);
  const exists = (p) => taken.has(p);
  const dst = buildOutputPath({
    dstDir: '/tmp',
    title: 'title',
    timestamp: '20260101-000000',
    exists,
  });
  assert.equal(dst, '/tmp/20260101-000000_title_2.md');
});

test('buildOutputPath は衝突なしならカウンタなし', () => {
  const exists = () => false;
  const dst = buildOutputPath({
    dstDir: '/tmp',
    title: 'foo',
    timestamp: '20260101-000000',
    exists,
  });
  assert.equal(dst, '/tmp/20260101-000000_foo.md');
});

test('buildOutputPath は title が空なら untitled', () => {
  const exists = () => false;
  const dst = buildOutputPath({
    dstDir: '/tmp',
    title: '',
    timestamp: '20260101-000000',
    exists,
  });
  assert.equal(dst, '/tmp/20260101-000000_untitled.md');
});
