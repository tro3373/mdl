// YouTube watch pages are rendered client-side, so `fetch` + Readability yields
// nothing useful. Title, channel and description come from the
// `ytInitialPlayerResponse` JSON embedded in the watch page. The caption
// `baseUrl`s in that JSON return an empty body without the player's
// proof-of-origin tokens, so the transcript is fetched with yt-dlp instead.

import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { escapeMd } from './x.mjs';

const execFileAsync = promisify(execFile);

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
]);

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const ID_PATH = /^\/(?:shorts|live|embed)\/([^/]+)/;

const PAGE_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'ja,en;q=0.8',
};

const YTDLP_TIMEOUT_MS = 120_000;

export function parseVideoId(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const candidate = pickCandidate(host, parsed);
  return candidate && VIDEO_ID.test(candidate) ? candidate : null;
}

function pickCandidate(host, parsed) {
  if (host === 'youtu.be') return parsed.pathname.slice(1).split('/')[0];
  if (!YOUTUBE_HOSTS.has(host)) return null;
  if (parsed.pathname === '/watch') return parsed.searchParams.get('v');
  return ID_PATH.exec(parsed.pathname)?.[1] ?? null;
}

export function matches(url) {
  return parseVideoId(url) !== null;
}

function watchUrl(id) {
  return `https://www.youtube.com/watch?v=${id}`;
}

export function parseWatchPage(html) {
  const m = /ytInitialPlayerResponse\s*=\s*(\{.+?\});(?:var|<\/script>)/s.exec(html);
  if (!m) return null;
  let player;
  try {
    player = JSON.parse(m[1]);
  } catch {
    return null;
  }
  const details = player.videoDetails;
  if (!details?.videoId) return null;
  return {
    id: details.videoId,
    title: details.title || '',
    channel: details.author || '',
    description: details.shortDescription || '',
    lengthSeconds: Number(details.lengthSeconds) || 0,
    publishDate: player.microformat?.playerMicroformatRenderer?.publishDate || '',
    status: player.playabilityStatus?.status || '',
    captionTracks:
      player.captions?.playerCaptionsTracklistRenderer?.captionTracks || [],
  };
}

// Translation tracks are never offered in `captionTracks`; the original
// language is the one YouTube auto-generated (`kind: "asr"`).
export function pickTrack(captionTracks) {
  const isAsr = (t) => t.kind === 'asr';
  const isManual = (t) => !t.kind;
  const asr = captionTracks.find(isAsr);
  const manual = captionTracks.find(
    (t) => isManual(t) && asr && t.languageCode === asr.languageCode
  );
  if (manual) return { languageCode: manual.languageCode, auto: false };
  if (asr) return { languageCode: asr.languageCode, auto: true };
  const firstManual = captionTracks.find(isManual);
  if (firstManual) return { languageCode: firstManual.languageCode, auto: false };
  return null;
}

const CJK = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u3000-\\u303F\\uFF00-\\uFFEF]';
const CJK_LINE_BREAK = new RegExp(`(?<=${CJK})\\s*\\n\\s*(?=${CJK})`, 'gu');

function joinCaptionLines(text) {
  return text.replace(CJK_LINE_BREAK, '').replace(/\s+/g, ' ').trim();
}

export function json3ToParagraphs(json3, chunkMs = 60000) {
  const paragraphs = [];
  let bucket = -1;
  for (const event of json3?.events || []) {
    const text = (event.segs || []).map((s) => s.utf8 ?? '').join('');
    if (!text) continue;
    const isBlank = text.trim() === '';
    const eventBucket = Math.floor((event.tStartMs || 0) / chunkMs);
    const last = paragraphs.at(-1);
    if (!isBlank && (!last || eventBucket !== bucket)) {
      paragraphs.push({ startMs: event.tStartMs || 0, raw: '' });
      bucket = eventBucket;
    }
    if (paragraphs.length > 0) paragraphs.at(-1).raw += text;
  }
  return paragraphs
    .map(({ startMs, raw }) => ({ startMs, text: joinCaptionLines(raw) }))
    .filter((p) => p.text);
}

export function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

function escapeText(s) {
  return escapeMd(s).replace(/</g, '\\<');
}

const BARE_URL = /https?:\/\/[^\s<>]+/g;
const TRAILING_PUNCT = /[.,;:!?)\]}'"」』）。、]+$/;

function renderLine(line) {
  let out = '';
  let cur = 0;
  for (const m of line.matchAll(BARE_URL)) {
    const url = m[0].replace(TRAILING_PUNCT, '');
    out += escapeText(line.slice(cur, m.index)) + `<${url}>`;
    cur = m.index + url.length;
  }
  return out + escapeText(line.slice(cur));
}

function renderDescription(description) {
  return description
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((para) =>
      para
        .split('\n')
        .map((l) => renderLine(l.trimEnd()))
        .join('  \n')
    )
    .join('\n\n');
}

function renderTranscript(transcript, id) {
  const note = transcript.auto ? ' (auto-generated)' : '';
  const lines = transcript.paragraphs.map((p) => {
    const sec = Math.floor(p.startMs / 1000);
    return `[${formatClock(sec)}](${watchUrl(id)}&t=${sec}s) ${escapeText(p.text)}`;
  });
  return [`Language: ${transcript.languageCode}${note}`, ...lines].join('\n\n');
}

function publishedDate(publishDate) {
  return /^\d{4}-\d{2}-\d{2}/.test(publishDate) ? publishDate.slice(0, 10) : '';
}

export function postedAt(video) {
  const d = new Date(video.publishDate);
  return video.publishDate && !Number.isNaN(d.getTime()) ? d.toISOString() : '';
}

export function videoToMarkdown(video, transcript) {
  const byline = [
    video.channel && escapeText(video.channel),
    publishedDate(video.publishDate),
    video.lengthSeconds > 0 && formatClock(video.lengthSeconds),
  ].filter(Boolean);

  const parts = [`# ${escapeText(video.title)}`];
  if (byline.length > 0) parts.push(`-- ${byline.join(' · ')}`);
  if (video.description.trim()) {
    parts.push('## Description', renderDescription(video.description));
  }
  if (transcript?.paragraphs.length) {
    parts.push('## Transcript', renderTranscript(transcript, video.id));
  }
  return `${parts.join('\n\n')}\n`;
}

function ytdlpCommand() {
  return process.env.MDL_YTDLP || 'yt-dlp';
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function fetchTranscript(id, track) {
  const dir = await mkdtemp(join(tmpdir(), 'mdl-yt-'));
  try {
    await execFileAsync(
      ytdlpCommand(),
      [
        '--skip-download',
        track.auto ? '--write-auto-subs' : '--write-subs',
        '--sub-langs',
        `^${escapeRegExp(track.languageCode)}$`,
        '--sub-format',
        'json3',
        '--no-playlist',
        '-o',
        join(dir, 'sub.%(ext)s'),
        watchUrl(id),
      ],
      { timeout: YTDLP_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }
    );
    const file = (await readdir(dir)).find((f) => f.endsWith('.json3'));
    if (!file) throw new Error('yt-dlp wrote no subtitle file');
    const paragraphs = json3ToParagraphs(JSON.parse(await readFile(join(dir, file), 'utf8')));
    if (paragraphs.length === 0) throw new Error('subtitle file has no text');
    return { languageCode: track.languageCode, auto: track.auto, paragraphs };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function tryTranscript(video) {
  const track = pickTrack(video.captionTracks);
  if (!track) {
    process.stderr.write('==> youtube: no captions available, skipping transcript\n');
    return null;
  }
  try {
    return await fetchTranscript(video.id, track);
  } catch (err) {
    const reason =
      err.code === 'ENOENT'
        ? `${ytdlpCommand()} not found (install yt-dlp for transcripts)`
        : String(err.stderr || err.message).trim().split('\n').at(-1);
    process.stderr.write(`==> youtube: transcript skipped: ${reason}\n`);
    return null;
  }
}

async function fetchVideo(id) {
  try {
    const res = await fetch(watchUrl(id), { redirect: 'follow', headers: PAGE_HEADERS });
    if (!res.ok) {
      process.stderr.write(`==> youtube: watch page returned HTTP ${res.status}\n`);
      return null;
    }
    const video = parseWatchPage(await res.text());
    if (!video) {
      process.stderr.write('==> youtube: player response not found in watch page\n');
      return null;
    }
    if (video.status !== 'OK') {
      process.stderr.write(`==> youtube: video not playable (${video.status || 'unknown'})\n`);
      return null;
    }
    return video;
  } catch (err) {
    process.stderr.write(`==> youtube: watch page fetch failed: ${err.message}\n`);
    return null;
  }
}

export async function run({ url }) {
  const id = parseVideoId(url);
  if (!id) return null;

  const video = await fetchVideo(id);
  if (!video) return null;

  const transcript = await tryTranscript(video);
  return {
    markdown: videoToMarkdown(video, transcript),
    title: video.title,
    source: watchUrl(id),
    meta: { author: video.channel, posted: postedAt(video) },
  };
}
