// X (Twitter) status pages are behind a login wall, so `fetch` + Readability
// silently returns the login prompt instead of the post. FxTwitter's public API
// returns the post as JSON (text with t.co expanded, media, quote, link card),
// which is both richer and cheaper than parsing HTML.
// API shape: https://github.com/FixTweet/FxTwitter (packages/atmosphere/src/types/api-schemas.ts)

import { escapeMd, quoteMd } from '../markdown.mjs';
import { hasArticleBody, renderArticleBody, renderArticleTitle } from './x-article.mjs';
import { renderMedia } from './x-media.mjs';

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

const ARTICLE_LINK_ONLY = /^https:\/\/(?:x|twitter)\.com\/i\/article\/\d+$/;

function renderPostText(tweet) {
  const redundant =
    hasArticleBody(tweet.article) && ARTICLE_LINK_ONLY.test((tweet.text || '').trim());
  return redundant ? '' : renderText(tweet.raw_text, tweet.text);
}

function renderNestedArticle(article, imageStyle, level) {
  return [
    renderArticleTitle(article, level),
    renderArticleBody(article, { imageStyle, level }),
  ]
    .filter(Boolean)
    .join('\n\n');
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
  const text = renderPostText(quote);
  if (text) blocks.push(text);
  if (quote.article) blocks.push(renderNestedArticle(quote.article, imageStyle, 2));
  const media = renderMedia(quote.media, imageStyle);
  if (media) blocks.push(media);
  if (quote.url) blocks.push(`<${quote.url}>`);
  if (blocks.length === 0) return '';
  return quoteMd(blocks.join('\n\n'));
}

// API v1 returns the handle and the status id as two strings, v2 one object.
function replyTarget(tweet) {
  return typeof tweet.replying_to === 'string'
    ? { screen_name: tweet.replying_to, status: tweet.replying_to_status }
    : tweet.replying_to;
}

function renderReplyingTo(tweet) {
  const target = replyTarget(tweet);
  if (!target?.screen_name) return '';
  const profile = `https://x.com/${target.screen_name}`;
  const url = target.url || (target.status ? `${profile}/status/${target.status}` : profile);
  return `Replying to [@${target.screen_name}](${url})`;
}

export function postedAt(tweet) {
  if (typeof tweet.created_timestamp === 'number') {
    return new Date(tweet.created_timestamp * 1000).toISOString();
  }
  const d = new Date(tweet.created_at);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

export function buildTitle(tweet) {
  if (tweet.article?.title) return tweet.article.title.replace(/\s+/g, ' ').trim();
  const label = authorLabel(tweet.author);
  return label ? `${label} on X` : 'X';
}

function renderAttachments(tweet, imageStyle) {
  return [
    renderMedia(tweet.media, imageStyle),
    renderPoll(tweet.poll),
    renderCard(tweet.card),
    renderQuote(tweet.quote, imageStyle),
  ];
}

function renderPostedAt(tweet) {
  const iso = postedAt(tweet);
  return iso ? ` ${iso.slice(0, 16).replace('T', ' ')} UTC` : '';
}

function renderContinuation(tweet, imageStyle) {
  return [
    renderPostText(tweet),
    tweet.article ? renderNestedArticle(tweet.article, imageStyle, 3) : '',
    ...renderAttachments(tweet, imageStyle),
    `-- <${tweet.url}>${renderPostedAt(tweet)}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function tweetToMarkdown(tweet, opts = {}) {
  const imageStyle = opts.imageStyle || 'default';
  const continuation = opts.continuation || [];
  const label = authorLabel(tweet.author);
  const author = tweet.author?.url ? `[${label}](${tweet.author.url})` : label;

  const parts = [
    tweet.article?.title
      ? renderArticleTitle(tweet.article, 1)
      : `# ${buildTitle(tweet)}`,
    renderReplyingTo(tweet),
    renderPostText(tweet),
    tweet.article ? renderArticleBody(tweet.article, { imageStyle, level: 1 }) : '',
    ...renderAttachments(tweet, imageStyle),
    `-- ${author}${renderPostedAt(tweet)}`,
  ];
  if (continuation.length > 0) {
    parts.push(
      '## Thread',
      continuation.map((t) => renderContinuation(t, imageStyle)).join('\n\n---\n\n')
    );
  }
  return `${parts.filter(Boolean).join('\n\n')}\n`;
}

async function fetchJson(path, { signal } = {}) {
  const res = await fetch(`${apiBase()}${path}`, {
    redirect: 'follow',
    headers: { Accept: 'application/json' },
    signal,
  });
  return res.json();
}

const OPTIONAL_FETCH_TIMEOUT_MS = 20_000;

async function fetchOptional(path, pick, consequence) {
  try {
    const signal = AbortSignal.timeout(OPTIONAL_FETCH_TIMEOUT_MS);
    const payload = await fetchJson(path, { signal });
    const found = pick(payload);
    if (found) return found;
    process.stderr.write(
      `==> fxtwitter returned nothing usable for ${path}, ${consequence}: ${payload?.code ?? '?'}\n`
    );
  } catch (err) {
    process.stderr.write(
      `==> fxtwitter fetch failed for ${path}, ${consequence}: ${err.message}\n`
    );
  }
  return null;
}

function postsAfter(thread, tweet) {
  const at = thread.findIndex((t) => t.id === tweet.id);
  if (at < 0) return null;
  return thread
    .slice(at + 1)
    .filter(
      (t) => t.type !== 'tombstone' && t.author?.screen_name === tweet.author?.screen_name
    );
}

// API v2 threads leave out the body of articles that their posts quote.
async function withArticleBodies(post) {
  const articles = [post.article, post.quote?.article].filter(Boolean);
  if (articles.every(hasArticleBody)) return post;
  const full = await fetchOptional(
    `/status/${post.id}`,
    (payload) => payload?.tweet || payload?.status,
    'saving the article preview only'
  );
  return full || post;
}

async function fetchContinuation(tweet) {
  const posts = await fetchOptional(
    `/2/thread/${tweet.id}`,
    (payload) => Array.isArray(payload?.thread) && postsAfter(payload.thread, tweet),
    'saving the post alone'
  );
  return Promise.all((posts || []).map(withArticleBodies));
}

export async function run({ url, imageStyle }) {
  const id = parseStatusId(url);
  if (!id) return null;

  let payload;
  try {
    payload = await fetchJson(`/status/${id}`);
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

  const continuation = await fetchContinuation(tweet);
  return {
    markdown: tweetToMarkdown(tweet, { imageStyle, continuation }),
    title: buildTitle(tweet),
    source: tweet.url || url,
    meta: {
      author: tweet.author?.screen_name ? `@${tweet.author.screen_name}` : '',
      posted: postedAt(tweet),
    },
  };
}
