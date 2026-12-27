import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTitle, run, tweetToMarkdown } from '../src/engines/x.mjs';

const block = (type, text, extra = {}) => ({
  type,
  text,
  data: {},
  entityRanges: [],
  inlineStyleRanges: [],
  ...extra,
});
const atomic = (key) =>
  block('atomic', ' ', { entityRanges: [{ key, offset: 0, length: 1 }] });
const entity = (key, type, data = {}) => ({ key: String(key), value: { type, data } });

const article = (blocks, extra = {}) => ({
  id: '900',
  title: 'An Article',
  preview_text: 'preview',
  content: { blocks, entityMap: extra.entityMap || [] },
  media_entities: extra.media_entities || [],
  cover_media: extra.cover_media,
});

const post = (overrides = {}) => ({
  id: '20',
  url: 'https://x.com/jack/status/20',
  text: 'https://x.com/i/article/900',
  raw_text: {
    text: 'https://t.co/abc',
    display_text_range: [0, 16],
    facets: [
      { type: 'url', indices: [0, 16], replacement: 'https://x.com/i/article/900' },
    ],
  },
  author: { screen_name: 'jack', name: 'jack', url: 'https://x.com/jack' },
  media: {},
  created_timestamp: 1142974214,
  ...overrides,
});

const SIGNATURE = '-- [jack (@jack)](https://x.com/jack) 2006-03-21 20:50 UTC\n';

function bodyOf(blocks, extra, opts) {
  const md = tweetToMarkdown(post({ article: article(blocks, extra) }), opts);
  assert.ok(md.startsWith('# An Article\n\n'), md);
  assert.ok(md.endsWith(`\n\n${SIGNATURE}`), md);
  return md.slice('# An Article\n\n'.length, -`\n\n${SIGNATURE}`.length);
}

test('記事の題が title と H1 になり、記事へのリンクだけの本文は出さない', () => {
  const tweet = post({ article: article([block('unstyled', 'body')]) });
  assert.equal(buildTitle(tweet), 'An Article');
  assert.equal(tweetToMarkdown(tweet), `# An Article\n\nbody\n\n${SIGNATURE}`);
});

test('記事に添えた文は残す', () => {
  const md = tweetToMarkdown(
    post({
      text: 'read https://x.com/i/article/900',
      raw_text: { text: 'read it', display_text_range: [0, 7], facets: [] },
      article: article([block('unstyled', 'body')]),
    })
  );
  assert.equal(md, `# An Article\n\nread it\n\nbody\n\n${SIGNATURE}`);
});

test('記事の本文が API の応答に無ければ、preview とリンクを残す', () => {
  const md = tweetToMarkdown(post({ article: article([]) }));
  assert.match(md, /^<https:\/\/x\.com\/i\/article\/900>$/m);
  assert.match(md, /^preview$/m);
});

test('記事のブロックを Markdown にする', () => {
  const cases = [
    {
      name: '見出しは H1 の下の階層になる',
      blocks: [block('header-one', 'A'), block('header-two', 'B\nC')],
      want: '## A\n\n### B C',
    },
    {
      name: '連続する箇条書きは詰め、番号は連番にする',
      blocks: [
        block('ordered-list-item', 'a'),
        block('ordered-list-item', 'b\nc'),
        block('unordered-list-item', 'd'),
        block('unordered-list-item', 'e'),
        block('unstyled', 'f'),
        block('ordered-list-item', 'g'),
      ],
      want: '1. a\n2. b\n   c\n\n- d\n- e\n\nf\n\n1. g',
    },
    {
      name: '連続する引用は 1 つの引用にする',
      blocks: [block('blockquote', 'a\nb'), block('blockquote', 'c')],
      want: '> a\n> b\n>\n> c',
    },
    {
      name: '空のブロックは飛ばす',
      blocks: [block('unstyled', 'a'), block('unstyled', ''), block('unstyled', 'b')],
      want: 'a\n\nb',
    },
    {
      name: '空のブロックを挟んでも番号は続く',
      blocks: [
        block('ordered-list-item', 'a'),
        block('ordered-list-item', 'b'),
        block('unstyled', ''),
        block('ordered-list-item', 'c'),
      ],
      want: '1. a\n2. b\n3. c',
    },
    {
      name: '行頭の記号だけをエスケープする',
      blocks: [
        block('unstyled', '- a - b', {
          inlineStyleRanges: [{ offset: 2, length: 1, style: 'Bold' }],
        }),
      ],
      want: '\\- **a** - b',
    },
  ];
  for (const { name, blocks, want } of cases) {
    assert.equal(bodyOf(blocks), want, name);
  }
});

test('記事の装飾とリンク', () => {
  const link = (offset, length) => ({ entityRanges: [{ key: 1, offset, length }] });
  const cases = [
    {
      name: '範囲はコードポイントで数える',
      block: block('unstyled', '🎉 docs here', {
        ...link(2, 4),
        inlineStyleRanges: [{ offset: 7, length: 4, style: 'Bold' }],
      }),
      url: 'https://example.com/',
      want: '🎉 [docs](https://example.com/) **here**',
    },
    {
      name: '装飾の端の空白は記号の外へ出す',
      block: block('unstyled', 'a b c', {
        inlineStyleRanges: [{ offset: 1, length: 3, style: 'Bold' }],
      }),
      want: 'a **b** c',
    },
    {
      name: '装飾は改行をまたがない',
      block: block('unstyled', 'a\nb', {
        inlineStyleRanges: [{ offset: 0, length: 3, style: 'Bold' }],
      }),
      want: '**a**\n**b**',
    },
    {
      name: '重なる装飾は入れ子にする',
      block: block('unstyled', 'abc', {
        inlineStyleRanges: [
          { offset: 0, length: 3, style: 'Bold' },
          { offset: 1, length: 1, style: 'Italic' },
        ],
      }),
      want: '**a*b*c**',
    },
    {
      name: '括弧を含む URL は <> で囲む',
      block: block('unstyled', 'wiki', link(0, 4)),
      url: 'https://example.com/a_(b)',
      want: '[wiki](<https://example.com/a_(b)>)',
    },
    {
      name: 'mention の URL から @ を外す',
      block: block('unstyled', '@foo', link(0, 4)),
      url: 'https://x.com/@foo',
      want: '[@foo](https://x.com/foo)',
    },
    {
      name: 'entity の無い URL は autolink にする',
      block: block('unstyled', 'see https://e.com/a_b', {
        data: { urls: [{ fromIndex: 4, toIndex: 21, text: 'https://e.com/a_b' }] },
      }),
      want: 'see <https://e.com/a_b>',
    },
  ];
  for (const { name, block: b, url, want } of cases) {
    const entityMap = url ? [entity(1, 'LINK', { url })] : [];
    assert.equal(bodyOf([b], { entityMap }), want, name);
  }
});

const MEDIA = {
  entityMap: [
    entity(0, 'MEDIA', { mediaItems: [{ mediaId: 'p' }], caption: 'a *cap*' }),
    entity(1, 'MEDIA', { mediaItems: [{ mediaId: 'v' }] }),
  ],
  cover_media: {
    media_info: { __typename: 'ApiImage', original_img_url: 'https://e.com/c.jpg' },
  },
  media_entities: [
    {
      media_id: 'p',
      media_info: { __typename: 'ApiImage', original_img_url: 'https://e.com/p.jpg' },
    },
    {
      media_id: 'v',
      media_info: {
        __typename: 'ApiVideo',
        preview_image: { original_img_url: 'https://e.com/t.jpg' },
        variants: [
          { content_type: 'application/x-mpegURL', url: 'https://e.com/v.m3u8' },
          { content_type: 'video/mp4', bit_rate: 1, url: 'https://e.com/low.mp4' },
          { content_type: 'video/mp4', bit_rate: 2, url: 'https://e.com/high.mp4' },
        ],
      },
    },
  ],
};

test('記事のカバー・画像・動画を出し、動画は bit_rate の高い mp4 を選ぶ', () => {
  assert.equal(
    bodyOf([atomic(0), atomic(1)], MEDIA),
    [
      '![photo](https://e.com/c.jpg)',
      '![photo](https://e.com/p.jpg)',
      'a \\*cap\\*',
      '![Video](https://e.com/t.jpg)',
      '[Video](https://e.com/high.mp4)',
    ].join('\n\n')
  );
});

test('記事の画像にも imageStyle が効く', () => {
  assert.equal(
    bodyOf([atomic(0), atomic(1)], MEDIA, { imageStyle: 'noImage' }),
    'a \\*cap\\*\n\n[Video](https://e.com/high.mp4)'
  );
  assert.match(
    bodyOf([atomic(0)], MEDIA, { imageStyle: 'obsidian' }),
    /^!\[\[https:\/\/e\.com\/p\.jpg\]\]$/m
  );
});

test('記事に埋め込まれたコード・投稿・リンク・区切り線を出す', () => {
  const code = '```js\nconst a_b = 1;\n```';
  const entityMap = [
    entity(0, 'MARKDOWN', { markdown: code }),
    entity(1, 'TWEET', { tweetId: '42' }),
    entity(2, 'LINK', { url: 'https://e.com/' }),
    entity(3, 'DIVIDER'),
  ];
  assert.equal(
    bodyOf([0, 1, 2, 3].map(atomic), { entityMap }),
    `${code}\n\n<https://x.com/i/status/42>\n\n<https://e.com/>\n\n---`
  );
});

test('引用した記事は引用の中に題と本文を出す', () => {
  const md = tweetToMarkdown(
    post({
      text: 'look',
      raw_text: { text: 'look', display_text_range: [0, 4], facets: [] },
      quote: post({
        url: 'https://x.com/jack/status/9',
        article: article([block('header-one', 'H'), block('unstyled', 'quoted')]),
      }),
    })
  );
  assert.equal(
    md,
    [
      '# jack (@jack) on X',
      'look',
      [
        '> **[jack (@jack)](https://x.com/jack)**',
        '> ## An Article',
        '> ### H',
        '> quoted',
        '> <https://x.com/jack/status/9>',
      ].join('\n>\n'),
      SIGNATURE,
    ].join('\n\n')
  );
});

const text = (id, body, screenName = 'jack') =>
  post({
    id,
    url: `https://x.com/${screenName}/status/${id}`,
    text: body,
    raw_text: { text: body, display_text_range: [0, body.length], facets: [] },
    author: { screen_name: screenName, name: screenName },
  });

async function runWith(t, thread) {
  t.mock.method(process.stderr, 'write', () => true);
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).endsWith('/2/thread/20')) return thread();
    return Response.json({ code: 200, tweet: text('20', 'first') });
  });
  const result = await run({ url: 'https://x.com/jack/status/20' });
  return result.markdown;
}

test('run は渡した投稿より後ろの本人の投稿だけを Thread に出す', async (t) => {
  const md = await runWith(t, () =>
    Response.json({
      code: 200,
      thread: [
        text('19', 'earlier'),
        text('20', 'first'),
        text('21', 'second'),
        text('22', 'stranger', 'other'),
        { type: 'tombstone', message: 'deleted' },
        text('23', 'third'),
      ],
    })
  );
  assert.equal(
    md.slice(md.indexOf('## Thread')),
    [
      '## Thread',
      'second',
      '-- <https://x.com/jack/status/21> 2006-03-21 20:50 UTC',
      '---',
      'third',
      '-- <https://x.com/jack/status/23> 2006-03-21 20:50 UTC\n',
    ].join('\n\n')
  );
  assert.doesNotMatch(md, /earlier|stranger|deleted/);
});

test('run は続きが無いか、スレッドを取れないとき、投稿だけを出す', async (t) => {
  const cases = [
    () => Response.json({ code: 200, thread: [text('20', 'first')] }),
    () => Response.json({ code: 404, thread: null }),
    () => Response.json({ code: 200, thread: [text('99', 'unrelated')] }),
    () => {
      throw new Error('offline');
    },
  ];
  for (const thread of cases) {
    const md = await runWith(t, thread);
    assert.match(md, /^first$/m);
    assert.doesNotMatch(md, /## Thread/);
    t.mock.restoreAll();
  }
});
