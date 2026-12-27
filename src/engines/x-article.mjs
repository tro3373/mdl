// X Articles arrive as Draft.js content state: a list of typed blocks, plus an
// entity map that ranges inside the blocks point into.
// https://github.com/FixTweet/FxTwitter (packages/atmosphere/src/types/api-schemas.ts)

import { escapeMd } from '../markdown.mjs';
import { renderMedia } from './x-media.mjs';

const STYLE_MARKS = { Bold: '**', Italic: '*', Strikethrough: '~~' };

const MENTION_URL = /^(https:\/\/x\.com\/)@/;

const GROUP_SEPARATORS = {
  'ordered-list-item': '\n',
  'unordered-list-item': '\n',
  blockquote: '\n>\n',
};

function escapeAt(text, atLineStart) {
  return atLineStart ? escapeMd(text) : escapeMd(`x${text}`).slice(1);
}

function renderLink(text, url) {
  if (text === url) return `<${url}>`;
  const target = /[\s()]/.test(url) ? `<${url}>` : url;
  return `[${escapeAt(text, false)}](${target})`;
}

function collectLinks(block, chars, entities) {
  const links = [];
  for (const { key, offset, length } of block.entityRanges || []) {
    const entity = entities.get(String(key));
    if (entity?.type !== 'LINK' || !entity.data?.url) continue;
    const url = entity.data.url.replace(MENTION_URL, '$1');
    links.push({ start: offset, end: offset + length, url });
  }
  for (const { fromIndex, toIndex, text } of block.data?.urls || []) {
    if (!/^https?:\/\//.test(text)) continue;
    if (chars.slice(fromIndex, toIndex).join('') !== text) continue;
    if (links.some((l) => fromIndex < l.end && l.start < toIndex)) continue;
    links.push({ start: fromIndex, end: toIndex, url: text });
  }
  return links.sort((a, b) => a.start - b.start);
}

// Ranges count code points, JS string indices count UTF-16 code units.
function splitRuns(block, chars, entities) {
  const styles = (block.inlineStyleRanges || []).filter((r) => STYLE_MARKS[r.style]);
  const marksAt = (pos) =>
    Object.keys(STYLE_MARKS)
      .filter((name) =>
        styles.some(
          (r) => r.style === name && r.offset <= pos && pos < r.offset + r.length
        )
      )
      .map((name) => STYLE_MARKS[name]);

  const cuts = styles.flatMap((r) => [r.offset, r.offset + r.length]);
  const runs = [];
  const pushText = (from, to) => {
    const inside = cuts.filter((c) => from < c && c < to);
    const points = [...new Set([from, ...inside, to])].sort((a, b) => a - b);
    for (let i = 0; i + 1 < points.length; i++) {
      const text = chars.slice(points[i], points[i + 1]).join('');
      runs.push({ text, marks: marksAt(points[i]) });
    }
  };

  let cur = 0;
  for (const { start, end, url } of collectLinks(block, chars, entities)) {
    if (start < cur || end > chars.length) continue;
    pushText(cur, start);
    const text = chars.slice(start, end).join('');
    runs.push({ text, marks: marksAt(start), url });
    cur = end;
  }
  pushText(cur, chars.length);
  return runs;
}

// Emphasis marks must touch non-space text and cannot span a line break, so
// whitespace is held back until the marks around it are settled.
function renderInline(block, entities) {
  let out = '';
  let gap = '';
  let open = [];

  const switchTo = (marks) => {
    let keep = 0;
    while (keep < open.length && open[keep] === marks[keep]) keep++;
    if (gap.includes('\n')) keep = 0;
    out += open.slice(keep).reverse().join('') + gap + marks.slice(keep).join('');
    gap = '';
    open = marks;
  };

  for (const { text, marks, url } of splitRuns(block, Array.from(block.text), entities)) {
    const pieces = url ? [text] : text.split(/(\s*\n\s*)/);
    for (const piece of pieces) {
      const core = piece.trim();
      if (!core) {
        gap += piece;
        continue;
      }
      const lead = piece.slice(0, piece.indexOf(core));
      gap += lead;
      const atLineStart = out === '' || gap.includes('\n');
      switchTo(marks);
      out += url ? renderLink(core, url) : escapeAt(core, atLineStart);
      gap = piece.slice(lead.length + core.length);
    }
  }
  gap = '';
  switchTo([]);
  return out;
}

function toMedia(info) {
  if (info.__typename === 'ApiImage') return { photos: [{ url: info.original_img_url }] };
  const [best] = (info.variants || [])
    .filter((v) => v.content_type === 'video/mp4')
    .sort((a, b) => (b.bit_rate || 0) - (a.bit_rate || 0));
  if (!best) return null;
  return {
    videos: [
      {
        type: info.__typename === 'ApiGif' ? 'gif' : 'video',
        url: best.url,
        thumbnail_url: info.preview_image?.original_img_url,
      },
    ],
  };
}

function warnSkipped(what) {
  process.stderr.write(`==> x article: skipped ${what}\n`);
  return '';
}

function renderMediaEntity(data, { mediaInfo, imageStyle }) {
  const items = (data.mediaItems || []).map(({ mediaId }) => {
    const media = mediaInfo.has(mediaId) ? toMedia(mediaInfo.get(mediaId)) : null;
    return media ? renderMedia(media, imageStyle) : warnSkipped(`media ${mediaId}`);
  });
  if (data.caption) items.push(escapeMd(data.caption));
  return items.filter(Boolean).join('\n\n');
}

function renderEntity(entity, ctx) {
  switch (entity?.type) {
    case 'DIVIDER':
      return '---';
    case 'LINK':
      return `<${entity.data.url}>`;
    case 'MARKDOWN':
      return entity.data.markdown.trim();
    case 'MEDIA':
      return renderMediaEntity(entity.data, ctx);
    case 'TWEET':
      return `<https://x.com/i/status/${entity.data.tweetId}>`;
    default:
      return warnSkipped(`unsupported block ${entity?.type ?? 'without entity'}`);
  }
}

function prefixLines(text, first, rest) {
  return first + text.split('\n').join(`\n${rest}`);
}

function renderBlock(block, position, ctx) {
  if (block.type === 'atomic') {
    return (block.entityRanges || [])
      .map((r) => renderEntity(ctx.entities.get(String(r.key)), ctx))
      .filter(Boolean)
      .join('\n\n');
  }
  const text = renderInline(block, ctx.entities);
  if (!text) return '';
  switch (block.type) {
    case 'header-one':
      return renderHeading(text, ctx.level + 1);
    case 'header-two':
      return renderHeading(text, ctx.level + 2);
    case 'blockquote':
      return prefixLines(text, '> ', '> ');
    case 'unordered-list-item':
      return prefixLines(text, '- ', '  ');
    case 'ordered-list-item': {
      const marker = `${position}. `;
      return prefixLines(text, marker, ' '.repeat(marker.length));
    }
    default:
      return text;
  }
}

function renderHeading(text, level) {
  return `${'#'.repeat(level)} ${text.replace(/\s*\n\s*/g, ' ')}`;
}

export function renderArticleTitle(article, level) {
  return article.title ? renderHeading(escapeMd(article.title.trim()), level) : '';
}

export function hasArticleBody(article) {
  return Boolean(article?.content?.blocks?.length);
}

export function renderArticleBody(article, { imageStyle, level }) {
  const cover = article.cover_media?.media_info;
  const coverMd = cover ? renderMedia(toMedia(cover), imageStyle) : '';
  if (!hasArticleBody(article)) {
    warnSkipped('body missing from the API response');
    return [coverMd, escapeMd(article.preview_text || '')].filter(Boolean).join('\n\n');
  }

  const ctx = {
    imageStyle,
    level,
    entities: new Map(
      (article.content.entityMap || []).map(({ key, value }) => [String(key), value])
    ),
    mediaInfo: new Map(
      (article.media_entities || []).map((m) => [m.media_id, m.media_info])
    ),
  };

  let out = coverMd;
  let prevType = '';
  let position = 0;
  for (const block of article.content.blocks) {
    position = block.type === prevType ? position + 1 : 1;
    const md = renderBlock(block, position, ctx);
    if (!md) {
      if (block.type === prevType) position--;
      continue;
    }
    const grouped = block.type === prevType && GROUP_SEPARATORS[block.type];
    if (out) out += grouped || '\n\n';
    out += md;
    prevType = block.type;
  }
  return out;
}
