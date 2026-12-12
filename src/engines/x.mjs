// X (Twitter) status pages are behind a login wall, so `fetch` + Readability
// silently returns the login prompt instead of the post. FxTwitter's public API
// returns the post as JSON (text with t.co expanded, media, quote, link card),
// which is both richer and cheaper than parsing HTML.
// API shape: https://github.com/FixTweet/FxTwitter (packages/atmosphere/src/types/api-schemas.ts)

const DEFAULT_API_BASE = 'https://api.fxtwitter.com';

const X_HOSTS = new Set([
  'x.com',
  'www.x.com',
  'mobile.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
  'vxtwitter.com',
  'fxtwitter.com',
  'fixupx.com',
]);

const STATUS_PATH = /^\/(?:i\/web|[A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d+)/;

export function parseStatusId(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!X_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  const m = STATUS_PATH.exec(parsed.pathname);
  return m ? m[1] : null;
}

export function matches(url) {
  return parseStatusId(url) !== null;
}

function apiBase() {
  return (process.env.MDL_FXTWITTER_API || DEFAULT_API_BASE).replace(/\/+$/, '');
}

// Facet indices count code points, JS string indices count UTF-16 code units.
// Splitting into a code point array keeps them aligned for posts with emoji.
export function escapeMd(s) {
  return s
    .replace(/([\\`*_[\]])/g, '\\$1')
    .replace(/^(\s*)([#>+-])/gm, '$1\\$2');
}

function renderFacet(facet, literal) {
  switch (facet.type) {
    case 'url':
      return `<${facet.replacement || facet.original || literal}>`;
    case 'mention':
      return `[${literal}](https://x.com/${literal.replace(/^@/, '')})`;
    case 'hashtag':
      return `[${literal}](https://x.com/hashtag/${literal.replace(/^[#＃]/, '')})`;
    default:
      return escapeMd(literal);
  }
}

export function renderText(rawText, fallbackText = '') {
  if (!rawText || typeof rawText.text !== 'string') {
    return fallbackText ? escapeMd(fallbackText) : '';
  }
  const chars = Array.from(rawText.text);
  const [start, end] = Array.isArray(rawText.display_text_range)
    ? rawText.display_text_range
    : [0, chars.length];
  const facets = [...(rawText.facets || [])]
    .filter((f) => Array.isArray(f.indices))
    .sort((a, b) => a.indices[0] - b.indices[0]);

  let out = '';
  let cur = start;
  for (const facet of facets) {
    const [s, e] = facet.indices;
    if (s < cur || e > end) continue;
    out += escapeMd(chars.slice(cur, s).join(''));
    out += renderFacet(facet, chars.slice(s, e).join(''));
    cur = e;
  }
  out += escapeMd(chars.slice(cur, end).join(''));
  return out.trim();
}

function renderImage(url, alt, imageStyle) {
  if (imageStyle === 'noImage') return '';
  if (imageStyle === 'obsidian' || imageStyle === 'obsidian-nofolder') {
    return `![[${url}]]`;
  }
  return `![${alt}](${url})`;
}

function renderMedia(media, imageStyle) {
  if (!media) return '';
  const out = [];
  for (const photo of media.photos || []) {
    out.push(renderImage(photo.url, photo.altText || 'photo', imageStyle));
  }
  for (const video of media.videos || []) {
    const label = video.type === 'gif' ? 'GIF' : 'Video';
    const thumb = video.thumbnail_url
      ? renderImage(video.thumbnail_url, label, imageStyle)
      : '';
    out.push(thumb ? `${thumb}\n\n[${label}](${video.url})` : `[${label}](${video.url})`);
  }
  if (media.external?.url) out.push(`[Video](${media.external.url})`);
  return out.filter(Boolean).join('\n\n');
}

function renderCard(card) {
  if (!card?.url) return '';
  const heading = card.title
    ? `**${escapeMd(card.title)}**${card.domain ? ` -- ${card.domain}` : ''}`
    : card.url;
  const lines = [heading];
  if (card.description) lines.push(escapeMd(card.description));
  lines.push(`<${card.url}>`);
  return lines.map((l) => `> ${l}`).join('\n>\n');
}

function renderPoll(poll) {
  if (!poll?.choices?.length) return '';
  const lines = poll.choices.map(
    (c) => `- ${escapeMd(c.label)} -- ${c.percentage}% (${c.count})`
  );
  lines.push(`- Total: ${poll.total_votes} votes, ${poll.time_left_en || ''}`.trimEnd());
  return lines.join('\n');
}

function authorLabel(author) {
  if (!author) return '';
  const handle = author.screen_name ? `@${author.screen_name}` : '';
  if (author.name && handle) return `${author.name} (${handle})`;
  return author.name || handle;
}

function renderQuote(quote, imageStyle) {
  if (!quote) return '';
  if (quote.type === 'tombstone') {
    const label = authorLabel(quote.author);
    return `> [!quote] ${label ? `${label}: ` : ''}${quote.message || 'unavailable'}`;
  }
  const blocks = [];
  const label = authorLabel(quote.author);
  if (label) {
    blocks.push(quote.author?.url ? `**[${label}](${quote.author.url})**` : `**${label}**`);
  }
  const body = renderText(quote.raw_text, quote.text);
  if (body) blocks.push(body);
  const media = renderMedia(quote.media, imageStyle);
  if (media) blocks.push(media);
  if (quote.url) blocks.push(`<${quote.url}>`);
  if (blocks.length === 0) return '';
  return blocks
    .join('\n\n')
    .split('\n')
    .map((l) => (l ? `> ${l}` : '>'))
    .join('\n');
}

function renderReplyingTo(replyingTo) {
  if (!replyingTo?.screen_name) return '';
  const url =
    replyingTo.url ||
    `https://x.com/${replyingTo.screen_name}/status/${replyingTo.status}`;
  return `Replying to [@${replyingTo.screen_name}](${url})`;
}

export function postedAt(tweet) {
  if (typeof tweet.created_timestamp === 'number') {
    return new Date(tweet.created_timestamp * 1000).toISOString();
  }
  const d = new Date(tweet.created_at);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

export function buildTitle(tweet) {
  const label = authorLabel(tweet.author);
  return label ? `${label} on X` : 'X';
}

export function tweetToMarkdown(tweet, opts = {}) {
  const imageStyle = opts.imageStyle || 'default';
  const iso = postedAt(tweet);
  const parts = [`# ${buildTitle(tweet)}`];

  const push = (s) => {
    if (s) parts.push(s);
  };
  push(renderReplyingTo(tweet.replying_to));
  push(renderText(tweet.raw_text, tweet.text));
  push(renderMedia(tweet.media, imageStyle));
  push(renderPoll(tweet.poll));
  push(renderCard(tweet.card));
  push(renderQuote(tweet.quote, imageStyle));

  const label = authorLabel(tweet.author);
  const author = tweet.author?.url ? `[${label}](${tweet.author.url})` : label;
  const when = iso ? ` ${iso.slice(0, 16).replace('T', ' ')} UTC` : '';
  push(`-- ${author}${when}`);

  return `${parts.join('\n\n')}\n`;
}

export async function run({ url, imageStyle }) {
  const id = parseStatusId(url);
  if (!id) return null;

  const endpoint = `${apiBase()}/status/${id}`;
  let payload;
  try {
    const res = await fetch(endpoint, {
      redirect: 'follow',
      headers: { Accept: 'application/json' },
    });
    payload = await res.json();
  } catch (err) {
    process.stderr.write(`==> fxtwitter fetch failed: ${err.message}\n`);
    return null;
  }

  const tweet = payload?.tweet || payload?.status;
  if (!tweet) {
    process.stderr.write(
      `==> fxtwitter returned no post: ${payload?.code ?? '?'} ${payload?.message ?? ''}\n`
    );
    return null;
  }

  return {
    markdown: tweetToMarkdown(tweet, { imageStyle }),
    title: buildTitle(tweet),
    source: tweet.url || url,
    meta: {
      author: tweet.author?.screen_name ? `@${tweet.author.screen_name}` : '',
      posted: postedAt(tweet),
    },
  };
}
