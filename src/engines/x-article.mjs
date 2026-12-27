import { escapeMd, quoteMd } from '../markdown.mjs';
import { renderMedia } from './x-media.mjs';

const MARKDOWN_MARKS = {
  Bold: ['**', '**'],
  Italic: ['*', '*'],
  Strikethrough: ['~~', '~~'],
};

const HTML_MARKS = {
  Bold: ['<strong>', '</strong>'],
  Italic: ['<em>', '</em>'],
  Strikethrough: ['<del>', '</del>'],
};

const MENTION_URL = /^(https:\/\/x\.com\/)@/;

const GROUP_SEPARATORS = {
  'ordered-list-item': '\n',
  'unordered-list-item': '\n',
  blockquote: '\n>\n',
};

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
  const ranges = (block.inlineStyleRanges || []).filter((r) => MARKDOWN_MARKS[r.style]);
  const stylesAt = (pos) =>
    Object.keys(MARKDOWN_MARKS).filter((style) =>
      ranges.some((r) => r.style === style && r.offset <= pos && pos < r.offset + r.length)
    );
  const styledRuns = (from, to) => {
    const inside = ranges
      .flatMap((r) => [r.offset, r.offset + r.length])
      .filter((cut) => from < cut && cut < to);
    const points = [...new Set([from, ...inside, to])].sort((a, b) => a - b);
    return points.slice(1).map((end, i) => ({
      text: chars.slice(points[i], end).join(''),
      styles: stylesAt(points[i]),
    }));
  };

  let cur = 0;
  const runs = [];
  for (const { start, end, url } of collectLinks(block, chars, entities)) {
    if (start < cur || end > chars.length) continue;
    runs.push(...styledRuns(cur, start), linkRun(styledRuns(start, end), url));
    cur = end;
  }
  runs.push(...styledRuns(cur, chars.length));
  return runs;
}

function linkRun(parts, url) {
  const shared = parts[0].styles.filter((s) => parts.every((p) => p.styles.includes(s)));
  return {
    text: parts.map((p) => p.text).join(''),
    styles: shared,
    url,
    label: parts.map((p) => ({
      text: p.text,
      styles: p.styles.filter((s) => !shared.includes(s)),
    })),
  };
}

function renderLink({ text, url, label }, marks) {
  if (text === url) return { md: `<${url}>`, safe: true };
  const target = /[\s()]/.test(url) ? `<${url}>` : url;
  const { md, safe } = renderRuns(label, marks, { atLineStart: false });
  return { md: `[${md}](${target})`, safe };
}

const ENDS_WITH_PUNCTUATION = /[\p{P}\p{S}]$/u;
const STARTS_WITH_PUNCTUATION = /^[\p{P}\p{S}]/u;

// https://spec.commonmark.org/0.31.2/#emphasis-and-strong-emphasis
function marksTakeEffect({ before, closing, space, opening, after }) {
  if (closing.length > 1 || opening.length > 1) return false;
  if (closing.length && opening.length && !space) return false;
  const closes =
    !closing.length ||
    !ENDS_WITH_PUNCTUATION.test(before) ||
    space !== '' ||
    after === '' ||
    STARTS_WITH_PUNCTUATION.test(after);
  const opens =
    !opening.length ||
    !STARTS_WITH_PUNCTUATION.test(after) ||
    space !== '' ||
    before === '' ||
    ENDS_WITH_PUNCTUATION.test(before);
  return closes && opens;
}

function renderRuns(runs, marks, { atLineStart }) {
  let md = '';
  let safe = true;
  let heldSpace = '';
  let openStyles = [];

  const append = (styles, text) => {
    let keep = 0;
    while (keep < openStyles.length && openStyles[keep] === styles[keep]) keep++;
    const crossesLineBreak = heldSpace.includes('\n');
    if (crossesLineBreak) keep = 0;
    const closing = openStyles.slice(keep).reverse();
    const opening = styles.slice(keep);
    safe &&= marksTakeEffect({
      before: md,
      closing,
      space: heldSpace,
      opening,
      after: text,
    });
    md += closing.map((s) => marks[s][1]).join('');
    md += heldSpace;
    md += opening.map((s) => marks[s][0]).join('');
    md += text;
    heldSpace = '';
    openStyles = styles;
  };

  for (const run of runs) {
    const pieces = run.url ? [run.text] : run.text.split(/(\s*\n\s*)/);
    for (const piece of pieces) {
      const core = piece.trim();
      if (!core) {
        heldSpace += piece;
        continue;
      }
      const lead = piece.slice(0, piece.indexOf(core));
      heldSpace += lead;
      if (run.url) {
        const link = renderLink(run, marks);
        safe &&= link.safe;
        append(run.styles, link.md);
      }
      if (!run.url) {
        const startsLine = (md === '' && atLineStart) || heldSpace.includes('\n');
        append(run.styles, escapeMd(core, { atLineStart: startsLine }));
      }
      heldSpace = piece.slice(lead.length + core.length);
    }
  }
  heldSpace = '';
  append([], '');
  return { md, safe };
}

function renderInline(block, entities) {
  const runs = splitRuns(block, Array.from(block.text), entities);
  const { md, safe } = renderRuns(runs, MARKDOWN_MARKS, { atLineStart: true });
  return safe ? md : renderRuns(runs, HTML_MARKS, { atLineStart: true }).md;
}

function toMedia(info) {
  if (!info) return null;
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
    const media = toMedia(mediaInfo.get(mediaId));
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
      return quoteMd(text);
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
  const coverMd = renderMedia(toMedia(article.cover_media?.media_info), imageStyle);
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
    const next = block.type === prevType ? position + 1 : 1;
    const md = renderBlock(block, next, ctx);
    if (!md) continue;
    position = next;
    const grouped = block.type === prevType && GROUP_SEPARATORS[block.type];
    if (out) out += grouped || '\n\n';
    out += md;
    prevType = block.type;
  }
  return out;
}
