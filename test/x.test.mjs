import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  matches,
  parseStatusId,
  renderText,
  tweetToMarkdown,
  buildTitle,
  postedAt,
} from '../src/engines/x.mjs';

// Trimmed from a real api.fxtwitter.com/status/20 response
// (https://x.com/jack/status/20 -- the first post on the platform).
const TWEET = {
  url: 'https://x.com/jack/status/20',
  id: '20',
  text: 'just setting up my twttr',
  raw_text: {
    text: 'just setting up my twttr',
    display_text_range: [0, 24],
    facets: [],
  },
  author: {
    screen_name: 'jack',
    url: 'https://x.com/jack',
    name: 'jack',
  },
  media: {},
  created_at: 'Tue Mar 21 20:50:14 +0000 2006',
  created_timestamp: 1142974214,
  lang: 'en',
  replying_to: null,
  is_note_tweet: false,
  community_note: null,
};

const withFields = (overrides) => ({ ...TWEET, ...overrides });

test('parseStatusId は x.com / twitter.com の status URL から id を取る', () => {
  const cases = [
    ['https://x.com/jack/status/20', '20'],
    ['https://twitter.com/jack/status/20?s=20&t=abc', '20'],
    ['https://mobile.x.com/foo/statuses/456', '456'],
    ['https://x.com/i/web/status/789', '789'],
    ['https://fxtwitter.com/foo/status/111', '111'],
  ];
  for (const [url, want] of cases) {
    assert.equal(parseStatusId(url), want, url);
  }
});

test('parseStatusId は status 以外の URL を弾く', () => {
  const cases = [
    'https://x.com/jack',
    'https://x.com/home',
    'https://example.com/foo/status/123',
    'https://notx.com/foo/status/123',
    'not a url',
  ];
  for (const url of cases) {
    assert.equal(parseStatusId(url), null, url);
    assert.equal(matches(url), false, url);
  }
});

test('renderText は facet の t.co を展開先の autolink に置き換える', () => {
  const md = renderText({
    text: 'read this https://t.co/abc123',
    display_text_range: [0, 29],
    facets: [
      {
        type: 'url',
        indices: [10, 29],
        original: 'https://t.co/abc123',
        replacement: 'https://example.com/article',
        display: 'example.com/artic…',
      },
    ],
  });
  assert.equal(md, 'read this <https://example.com/article>');
});

test('renderText は mention と hashtag をリンクにする', () => {
  const md = renderText({
    text: 'hi @foo #bar',
    display_text_range: [0, 12],
    facets: [
      { type: 'mention', indices: [3, 7] },
      { type: 'hashtag', indices: [8, 12] },
    ],
  });
  assert.equal(
    md,
    'hi [@foo](https://x.com/foo) [#bar](https://x.com/hashtag/bar)'
  );
});

test('renderText の facet indices はコードポイント基準で扱う', () => {
  // 絵文字はサロゲートペアなので、UTF-16 のまま slice すると 1 文字ずれる
  const md = renderText({
    text: '🎉 @foo',
    display_text_range: [0, 6],
    facets: [{ type: 'mention', indices: [2, 6] }],
  });
  assert.equal(md, '🎉 [@foo](https://x.com/foo)');
});

test('renderText は markdown 記法になる文字をエスケープする', () => {
  const md = renderText({
    text: '*bold* _x_ [a] # h',
    display_text_range: [0, 18],
    facets: [],
  });
  assert.equal(md, '\\*bold\\* \\_x\\_ \\[a\\] # h');
});

test('renderText は display_text_range の外側を落とす', () => {
  const md = renderText({
    text: 'body https://t.co/media',
    display_text_range: [0, 4],
    facets: [],
  });
  assert.equal(md, 'body');
});

test('renderText は raw_text が無ければ text にフォールバックする', () => {
  assert.equal(renderText(undefined, 'plain text'), 'plain text');
  assert.equal(renderText(undefined, ''), '');
});

test('buildTitle / postedAt', () => {
  assert.equal(buildTitle(TWEET), 'jack (@jack) on X');
  assert.equal(postedAt(TWEET), '2006-03-21T20:50:14.000Z');
});

test('tweetToMarkdown は見出し・本文・署名を組み立てる', () => {
  assert.equal(
    tweetToMarkdown(TWEET),
    [
      '# jack (@jack) on X',
      '',
      'just setting up my twttr',
      '',
      '-- [jack (@jack)](https://x.com/jack) 2006-03-21 20:50 UTC',
      '',
    ].join('\n')
  );
});

test('tweetToMarkdown はリンクカードを引用ブロックにする', () => {
  const md = tweetToMarkdown(
    withFields({
      card: {
        url: 'https://example.com/article',
        title: 'An Article',
        description: 'What it is about.',
        domain: 'example.com',
      },
    })
  );
  assert.match(md, /^> \*\*An Article\*\* -- example\.com$/m);
  assert.match(md, /^> What it is about\.$/m);
  assert.match(md, /^> <https:\/\/example\.com\/article>$/m);
});

test('tweetToMarkdown は画像を altText 付きで出す', () => {
  const md = tweetToMarkdown(
    withFields({
      media: {
        photos: [
          { type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg', altText: 'a cat' },
          { type: 'photo', url: 'https://pbs.twimg.com/media/b.jpg' },
        ],
      },
    })
  );
  assert.match(md, /!\[a cat\]\(https:\/\/pbs\.twimg\.com\/media\/a\.jpg\)/);
  assert.match(md, /!\[photo\]\(https:\/\/pbs\.twimg\.com\/media\/b\.jpg\)/);
});

test('tweetToMarkdown は imageStyle=noImage で画像を出さない', () => {
  const tweet = withFields({
    media: { photos: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' }] },
  });
  assert.doesNotMatch(tweetToMarkdown(tweet, { imageStyle: 'noImage' }), /!\[/);
});

test('tweetToMarkdown は imageStyle=obsidian で埋め込み記法を使う', () => {
  const tweet = withFields({
    media: { photos: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' }] },
  });
  assert.match(
    tweetToMarkdown(tweet, { imageStyle: 'obsidian' }),
    /!\[\[https:\/\/pbs\.twimg\.com\/media\/a\.jpg\]\]/
  );
});

test('tweetToMarkdown は動画をサムネイル + リンクで出す', () => {
  const md = tweetToMarkdown(
    withFields({
      media: {
        videos: [
          {
            type: 'video',
            url: 'https://video.twimg.com/v.mp4',
            thumbnail_url: 'https://pbs.twimg.com/thumb.jpg',
          },
        ],
      },
    })
  );
  assert.match(md, /!\[Video\]\(https:\/\/pbs\.twimg\.com\/thumb\.jpg\)/);
  assert.match(md, /\[Video\]\(https:\/\/video\.twimg\.com\/v\.mp4\)/);
});

test('tweetToMarkdown は引用ツイートを引用ブロックにする', () => {
  const md = tweetToMarkdown(
    withFields({
      quote: {
        type: 'status',
        url: 'https://x.com/other/status/999',
        text: 'quoted body',
        raw_text: { text: 'quoted body', display_text_range: [0, 11], facets: [] },
        author: { screen_name: 'other', name: 'Other', url: 'https://x.com/other' },
        media: {},
      },
    })
  );
  assert.match(md, /^> \*\*\[Other \(@other\)\]\(https:\/\/x\.com\/other\)\*\*$/m);
  assert.match(md, /^> quoted body$/m);
  assert.match(md, /^> <https:\/\/x\.com\/other\/status\/999>$/m);
});

test('tweetToMarkdown は削除済み引用を tombstone として出す', () => {
  const md = tweetToMarkdown(
    withFields({
      quote: { type: 'tombstone', reason: 'deleted', message: 'This Post was deleted' },
    })
  );
  assert.match(md, /> \[!quote\] This Post was deleted/);
});

test('tweetToMarkdown はリプライ先と投票を出す', () => {
  const md = tweetToMarkdown(
    withFields({
      replying_to: { screen_name: 'someone', status: '42' },
      poll: {
        choices: [
          { label: 'Yes', count: 6, percentage: 60 },
          { label: 'No', count: 4, percentage: 40 },
        ],
        total_votes: 10,
        ends_at: '',
        time_left_en: '1 day left',
      },
    })
  );
  assert.match(
    md,
    /Replying to \[@someone\]\(https:\/\/x\.com\/someone\/status\/42\)/
  );
  assert.match(md, /- Yes -- 60% \(6\)/);
  assert.match(md, /- Total: 10 votes, 1 day left/);
});

test('tweetToMarkdown は /status の応答にある文字列のリプライ先を出す', () => {
  const cases = [
    [
      { replying_to: 'someone', replying_to_status: '42' },
      'Replying to [@someone](https://x.com/someone/status/42)',
    ],
    [
      { replying_to: 'someone', replying_to_status: null },
      'Replying to [@someone](https://x.com/someone)',
    ],
  ];
  for (const [fields, want] of cases) {
    assert.equal(tweetToMarkdown(withFields(fields)).split('\n\n')[1], want);
  }
});
