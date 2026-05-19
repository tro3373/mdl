import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFrontmatter } from '../src/frontmatter.mjs';

test('buildFrontmatter は title/source/clipped を YAML として返す', () => {
  const fm = buildFrontmatter({
    title: 'Sample Title',
    source: 'https://example.com/foo',
    clipped: '2026-01-02T03:04:05Z',
  });
  assert.match(fm, /^---\n/);
  assert.match(fm, /title:\s*"Sample Title"/);
  assert.match(fm, /source:\s*"https:\/\/example\.com\/foo"/);
  assert.match(fm, /clipped:\s*"2026-01-02T03:04:05Z"/);
  assert.match(fm, /\n---\n$/);
});

test('buildFrontmatter は title 中のダブルクオートを安全にエスケープする', () => {
  const fm = buildFrontmatter({
    title: 'He said "hi"',
    source: 'https://example.com/',
    clipped: '2026-01-01T00:00:00Z',
  });
  assert.match(fm, /title:\s*"He said \\"hi\\""/);
});

test('buildFrontmatter は値が空のフィールドを省略する', () => {
  const fm = buildFrontmatter({ title: 'Only Title', source: '', clipped: '' });
  assert.match(fm, /title:\s*"Only Title"/);
  assert.doesNotMatch(fm, /source:/);
  assert.doesNotMatch(fm, /clipped:/);
});
