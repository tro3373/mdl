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

// Linux ext4 and macOS APFS reject a file name longer than 255 UTF-8 bytes.
const MAX_FILENAME_BYTES = 255;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function truncateToBytes(s, maxBytes) {
  let out = '';
  let used = 0;
  for (const { segment } of graphemes.segment(s)) {
    const size = Buffer.byteLength(segment, 'utf8');
    if (used + size > maxBytes) break;
    out += segment;
    used += size;
  }
  return out;
}

function fileName(timestamp, title, suffix) {
  const fixed = `${timestamp}_${suffix}.md`;
  const room = MAX_FILENAME_BYTES - Buffer.byteLength(fixed, 'utf8');
  return `${timestamp}_${truncateToBytes(title, room)}${suffix}.md`;
}

/**
 * Returns a path under dstDir that does not exist yet.
 * The file name is `<timestamp>_<title>[_<n>].md`, with the title cut so
 * the name stays within 255 UTF-8 bytes.
 */
export function buildOutputPath({ dstDir, title, timestamp, exists = existsSync }) {
  const safe = sanitizeTitle(title || 'untitled');
  let candidate = join(dstDir, fileName(timestamp, safe, ''));
  let n = 1;
  while (exists(candidate)) {
    candidate = join(dstDir, fileName(timestamp, safe, `_${n}`));
    n += 1;
  }
  return candidate;
}
