import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  matches,
  parseVideoId,
  parseWatchPage,
  pickTrack,
  json3ToParagraphs,
  formatClock,
  postedAt,
  videoToMarkdown,
} from '../src/engines/youtube.mjs';

const ID = 'oI7gyuR4nBM';

test('parseVideoId は対応する URL 形式から 11 文字の id を取る', () => {
  const cases = [
    [`https://www.youtube.com/watch?v=${ID}`, ID],
    [`https://youtube.com/watch?v=${ID}&t=30s`, ID],
    [`https://m.youtube.com/watch?feature=share&v=${ID}`, ID],
    [`https://music.youtube.com/watch?v=${ID}`, ID],
    [`https://www.youtube.com/shorts/${ID}`, ID],
    [`https://www.youtube.com/live/${ID}?si=abc`, ID],
    [`https://www.youtube.com/embed/${ID}`, ID],
    [`https://youtu.be/${ID}`, ID],
    [`https://youtu.be/${ID}?t=10`, ID],
    ['https://www.youtube.com/watch?v=a-_B1c2D3e4', 'a-_B1c2D3e4'],
  ];
  for (const [url, expected] of cases) {
    assert.equal(parseVideoId(url), expected, url);
    assert.equal(matches(url), true, url);
  }
});

test('parseVideoId は動画でない URL・不正な id を拒否する', () => {
  const cases = [
    'not a url',
    'https://www.youtube.com/',
    'https://www.youtube.com/watch',
    'https://www.youtube.com/watch?v=short',
    `https://www.youtube.com/watch?v=${ID}extra`,
    'https://www.youtube.com/playlist?list=PL1234567890A',
    'https://www.youtube.com/@channel',
    `https://example.com/watch?v=${ID}`,
    `https://notyoutube.com/watch?v=${ID}`,
    `https://www.youtube.com/shorts/`,
    `https://www.youtube.com/channel/${ID}`,
    'https://youtu.be/',
    'https://youtu.be/short',
  ];
  for (const url of cases) {
    assert.equal(parseVideoId(url), null, url);
    assert.equal(matches(url), false, url);
  }
});

const track = (languageCode, kind) => ({ languageCode, ...(kind ? { kind } : {}) });

test('pickTrack は原語の手動 > 自動生成 > 先頭の手動 の順に選ぶ', () => {
  const cases = [
    {
      name: '原語の手動字幕が自動生成より優先',
      tracks: [track('ja', 'asr'), track('en'), track('ja')],
      expected: { languageCode: 'ja', auto: false },
    },
    {
      name: '手動が無ければ自動生成',
      tracks: [track('ja', 'asr')],
      expected: { languageCode: 'ja', auto: true },
    },
    {
      name: '自動生成が原語を決め、別言語の手動字幕は選ばない',
      tracks: [track('en'), track('ja', 'asr')],
      expected: { languageCode: 'ja', auto: true },
    },
    {
      name: '自動生成が無ければ先頭の手動',
      tracks: [track('fr'), track('en')],
      expected: { languageCode: 'fr', auto: false },
    },
    { name: '空', tracks: [], expected: null },
  ];
  for (const { name, tracks, expected } of cases) {
    assert.deepEqual(pickTrack(tracks), expected, name);
  }
});

const ev = (tStartMs, ...texts) => ({
  tStartMs,
  segs: texts.map((utf8) => ({ utf8 })),
});

test('json3ToParagraphs は chunk 境界で段落を分け、先頭時刻を持つ', () => {
  const json3 = {
    events: [
      { tStartMs: 0, dDurationMs: 1000 },
      ev(920, 'one'),
      ev(30000, ' two'),
      ev(60000, 'three'),
      ev(125000, 'five'),
    ],
  };
  assert.deepEqual(json3ToParagraphs(json3, 60000), [
    { startMs: 920, text: 'one two' },
    { startMs: 60000, text: 'three' },
    { startMs: 125000, text: 'five' },
  ]);
});

test('json3ToParagraphs は CJK 同士の改行を詰め、それ以外は空白 1 つにする', () => {
  const cases = [
    {
      name: '日本語同士',
      events: [ev(0, 'メタン、', 'この'), ev(100, '\n'), ev(110, '箱の中身')],
      expected: 'メタン、この箱の中身',
    },
    {
      name: 'ラテン文字同士',
      events: [ev(0, 'hello'), ev(100, '\n'), ev(110, 'world')],
      expected: 'hello world',
    },
    {
      name: 'CJK とラテンの境界',
      events: [ev(0, '日本語'), ev(100, '\n'), ev(110, 'API')],
      expected: '日本語 API',
    },
    {
      name: '連続した空白',
      events: [ev(0, 'a  \n  b')],
      expected: 'a b',
    },
  ];
  for (const { name, events, expected } of cases) {
    assert.deepEqual(json3ToParagraphs({ events }), [{ startMs: 0, text: expected }], name);
  }
});

test('json3ToParagraphs は空の入力・空白だけの event から段落を作らない', () => {
  const cases = [
    { name: 'events 無し', json3: {} },
    { name: 'null', json3: null },
    { name: 'segs 無しだけ', json3: { events: [{ tStartMs: 0 }] } },
    { name: '改行だけ', json3: { events: [ev(0, '\n'), ev(70000, '\n')] } },
  ];
  for (const { name, json3 } of cases) {
    assert.deepEqual(json3ToParagraphs(json3), [], name);
  }
});

test('json3ToParagraphs は境界をまたぐ改行 event を前の段落に残す', () => {
  const json3 = { events: [ev(59000, 'あ'), ev(60500, '\n'), ev(61000, 'い')] };
  assert.deepEqual(json3ToParagraphs(json3), [
    { startMs: 59000, text: 'あ' },
    { startMs: 61000, text: 'い' },
  ]);
});

test('formatClock は 1 時間未満を m:ss、以上を h:mm:ss にする', () => {
  const cases = [
    [0, '0:00'],
    [5, '0:05'],
    [506, '8:26'],
    [3599, '59:59'],
    [3600, '1:00:00'],
    [3725.9, '1:02:05'],
  ];
  for (const [sec, expected] of cases) {
    assert.equal(formatClock(sec), expected, String(sec));
  }
});

const PAGE = `<html><script>var ytInitialPlayerResponse = ${JSON.stringify({
  playabilityStatus: { status: 'OK' },
  videoDetails: {
    videoId: ID,
    title: 'メタンの箱',
    author: 'Some Channel',
    lengthSeconds: '506',
    shortDescription: 'line1\nline2',
  },
  microformat: { playerMicroformatRenderer: { publishDate: '2026-12-11T01:00:07-08:00' } },
  captions: {
    playerCaptionsTracklistRenderer: {
      captionTracks: [{ languageCode: 'ja', kind: 'asr', baseUrl: 'https://x' }],
    },
  },
})};var meta = {};</script></html>`;

test('parseWatchPage は埋め込み player response から動画情報を取る', () => {
  assert.deepEqual(parseWatchPage(PAGE), {
    id: ID,
    title: 'メタンの箱',
    channel: 'Some Channel',
    description: 'line1\nline2',
    lengthSeconds: 506,
    publishDate: '2026-12-11T01:00:07-08:00',
    status: 'OK',
    captionTracks: [{ languageCode: 'ja', kind: 'asr', baseUrl: 'https://x' }],
  });
});

test('parseWatchPage は player response が無い・壊れた HTML で null', () => {
  const cases = [
    '<html></html>',
    '<script>ytInitialPlayerResponse = {not json};var a;</script>',
    '<script>ytInitialPlayerResponse = {"videoDetails":{}};var a;</script>',
  ];
  for (const html of cases) {
    assert.equal(parseWatchPage(html), null, html);
  }
});

test('postedAt は publishDate を ISO 文字列にし、不正なら空にする', () => {
  assert.equal(postedAt({ publishDate: '2026-12-11T01:00:07-08:00' }), '2026-12-11T09:00:07.000Z');
  assert.equal(postedAt({ publishDate: '' }), '');
  assert.equal(postedAt({ publishDate: 'garbage' }), '');
});

const VIDEO = {
  id: ID,
  title: 'メタンの箱',
  channel: 'Some Channel',
  description: 'line1\nline2 https://example.com/a_b_c.\n\n# not heading',
  lengthSeconds: 506,
  publishDate: '2026-12-11T01:00:07-08:00',
};

const TRANSCRIPT = {
  languageCode: 'ja',
  auto: true,
  paragraphs: [
    { startMs: 920, text: 'はじめに' },
    { startMs: 3725000, text: 'later [x]' },
  ],
};

test('videoToMarkdown は title・byline・Description・Transcript を出す', () => {
  assert.equal(
    videoToMarkdown(VIDEO, TRANSCRIPT),
    [
      '# メタンの箱',
      '-- Some Channel · 2026-12-11 · 8:26',
      '## Description',
      'line1  \nline2 <https://example.com/a_b_c>.\n\n\\# not heading',
      '## Transcript',
      'Language: ja (auto-generated)',
      `[0:00](https://www.youtube.com/watch?v=${ID}&t=0s) はじめに`,
      `[1:02:05](https://www.youtube.com/watch?v=${ID}&t=3725s) later \\[x\\]`,
    ].join('\n\n') + '\n'
  );
});

test('videoToMarkdown は transcript と description が無ければ節を省く', () => {
  const cases = [
    {
      name: 'transcript 無し',
      video: VIDEO,
      transcript: null,
      absent: ['## Transcript'],
      present: ['## Description'],
    },
    {
      name: '空の transcript',
      video: VIDEO,
      transcript: { languageCode: 'ja', auto: false, paragraphs: [] },
      absent: ['## Transcript'],
      present: ['## Description'],
    },
    {
      name: 'description 無し',
      video: { ...VIDEO, description: '  \n' },
      transcript: { ...TRANSCRIPT, auto: false },
      absent: ['## Description', '(auto-generated)'],
      present: ['## Transcript', 'Language: ja\n'],
    },
  ];
  for (const { name, video, transcript, absent, present } of cases) {
    const md = videoToMarkdown(video, transcript);
    for (const s of absent) assert.ok(!md.includes(s), `${name}: ${s}`);
    for (const s of present) assert.ok(md.includes(s), `${name}: ${s}`);
  }
});
