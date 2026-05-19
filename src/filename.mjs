import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function sanitizeTitle(s) {
  return String(s)
    .replace(/[\/:*?"<>|!]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-/, '')
    .replace(/-$/, '');
}

export function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    date.getFullYear().toString() +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    '-' +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}

export function extractTitleFromMarkdown(md) {
  if (!md) return '';
  const fmMatch = md.match(/^---\n([\s\S]*?)\n---/);
  if (fmMatch) {
    const line = fmMatch[1].split('\n').find((l) => /^title:/.test(l));
    if (line) {
      const v = line.replace(/^title:\s*/, '').replace(/^"(.*)"$/, '$1').trim();
      if (v) return v.replace(/\s+/g, '_');
    }
  }
  const headingMatch = md.match(/^#\s+(.+)$/m);
  if (headingMatch) {
    return headingMatch[1].trim().replace(/\s+/g, '_');
  }
  return '';
}

export function buildOutputPath({ dstDir, title, timestamp, exists = existsSync }) {
  const safe = sanitizeTitle(title || 'untitled');
  const base = `${timestamp}_${safe}`;
  let candidate = join(dstDir, `${base}.md`);
  let n = 1;
  while (exists(candidate)) {
    candidate = join(dstDir, `${base}_${n}.md`);
    n += 1;
  }
  return candidate;
}
