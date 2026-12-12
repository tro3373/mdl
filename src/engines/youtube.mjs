// Caption `baseUrl`s in `ytInitialPlayerResponse` return an empty body without
// the player's proof-of-origin tokens, so the transcript is fetched with yt-dlp.

import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { escapeMd } from '../markdown.mjs';
import { fetchHtml } from './primary.mjs';

const execFileAsync = promisify(execFile);

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
]);

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const ID_PATH = /^\/(?:shorts|live|embed)\/([^/]+)/;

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
  const m = /ytInitialPlayerResponse\s*=\s*(\{.+?\});(?:var meta|<\/script>)/s.exec(html);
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

export function pickTrack(captionTracks) {
  const isAsr = (t) => t.kind === 'asr';
  const isManual = (t) => !t.kind;
  const originalLanguage = captionTracks.find(isAsr)?.languageCode;
  const manual = captionTracks.find(
    (t) => isManual(t) && originalLanguage && t.languageCode === originalLanguage
  );
  if (manual) return { languageCode: manual.languageCode, auto: false };
  if (originalLanguage) return { languageCode: originalLanguage, auto: true };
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
  for (const event of json3?.events || []) {
    const text = (event.segs || []).map((s) => s.utf8 ?? '').join('');
    if (!text) continue;
    const startMs = event.tStartMs || 0;
    const bucket = Math.floor(startMs / chunkMs);
    const last = paragraphs.at(-1);
    if (text.trim() && last?.bucket !== bucket) {
      paragraphs.push({ startMs, bucket, raw: text });
      continue;
    }
    if (last) last.raw += (event.aAppend ? '' : '\n') + text;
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

const BARE_URL = /https?:\/\/[^\s<>]+/g;
const TRAILING_PUNCT = /[.,;:!?\]}'"」』）。、]+$/;

function trimUrl(raw) {
  const url = raw.replace(TRAILING_PUNCT, '');
  const unbalanced = url.endsWith(')') && url.split('(').length < url.split(')').length;
  return unbalanced ? trimUrl(url.slice(0, -1)) : url;
}

function renderLine(line) {
  let out = '';
  let cur = 0;
  for (const m of line.matchAll(BARE_URL)) {
    const url = trimUrl(m[0]);
    out += escapeMd(line.slice(cur, m.index)) + `<${url}>`;
    cur = m.index + url.length;
  }
  return out + escapeMd(line.slice(cur));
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
    return `[${formatClock(sec)}](${watchUrl(id)}&t=${sec}s) ${escapeMd(p.text)}`;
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
    video.channel && escapeMd(video.channel),
    publishedDate(video.publishDate),
    video.lengthSeconds > 0 && formatClock(video.lengthSeconds),
  ].filter(Boolean);

  const parts = [`# ${escapeMd(video.title)}`];
  if (byline.length > 0) parts.push(`-- ${byline.join(' · ')}`);
  if (video.description.trim()) {
    parts.push('## Description', renderDescription(video.description));
  }
  if (transcript?.paragraphs.length) {
    parts.push('## Transcript', renderTranscript(transcript, video.id));
  }
  return `${parts.join('\n\n')}\n`;
}

function warn(msg) {
  process.stderr.write(`==> youtube: ${msg}\n`);
}

function ytdlpCommand() {
  return process.env.MDL_YTDLP || 'yt-dlp';
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function fetchTranscript(id, track) {
  const dir = await mkdtemp(join(tmpdir(), 'mdl-yt-'));
  try {
    await execFileAsync(
      ytdlpCommand(),
      [
        '--skip-download',
        '--ignore-no-formats-error',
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
      { cwd: dir, timeout: YTDLP_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }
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
    warn('no captions available, skipping transcript');
    return null;
  }
  try {
    return await fetchTranscript(video.id, track);
  } catch (err) {
    const reason =
      err.code === 'ENOENT'
        ? `${ytdlpCommand()} not found (install yt-dlp for transcripts)`
        : String(err.stderr || err.message).trim().split('\n').at(-1);
    warn(`transcript skipped: ${reason}`);
    return null;
  }
}

async function fetchVideo(id) {
  try {
    const html = await fetchHtml(watchUrl(id));
    const video = parseWatchPage(html);
    if (!video) {
      warn('player response not found in watch page');
      return null;
    }
    if (video.status !== 'OK') {
      warn(`video not playable (${video.status || 'unknown'})`);
      return null;
    }
    return video;
  } catch (err) {
    warn(`watch page fetch failed: ${err.message}`);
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
