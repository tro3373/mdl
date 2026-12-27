# mdl

`mdl` is a shell-independent CLI that turns web pages into MarkSnip-compatible
Markdown. It runs on Node 20+ (or Bun) and chains Mozilla Readability,
Turndown + GFM, highlight.js, and a small set of custom rules
(`<mark>`, MathML, `<table>` with row/col-span, MarkSnip-style code fences,
heading-link flattening) into a single pipeline.

## Install / Run

### One-off via `npx`

```sh
npx github:tro3373/mdl https://example.com/
```

### Local development

```sh
git clone https://github.com/tro3373/mdl
cd mdl
npm install              # or `bun install`
npm link                 # exposes the `mdl` command globally
mdl https://example.com/
```

To unlink later: `npm unlink -g mdl`.

## Usage

```sh
mdl [options] <url> [<url> ...]
cat urls.txt | mdl [options]
```

### Options

| Flag                          | Description                                                                 |
| ----------------------------- | --------------------------------------------------------------------------- |
| `-h, --help`                  | Show usage                                                                  |
| `-d, --dst <dir>`             | Destination directory (default: current directory). Created if missing.     |
| `--image-style <style>`       | `default` / `obsidian` / `obsidian-nofolder` / `base64` / `noImage`         |
| `--fallback <list>`           | Comma-separated fallback engines (`playwright`, `markitdown`, `none`)       |
| `--no-frontmatter`            | Skip the YAML frontmatter (`title` / `source` / `clipped`)                  |
| `--stdout`                    | Print to stdout instead of saving a file (pipe-friendly)                    |

The default fallback chain is `markitdown`. Engines are tried in order after
the built-in `primary` (`fetch` + Readability) pass. Unknown engines fail fast.

### Examples

```sh
# Save to the current directory as <YYYYMMDD-HHMMSS>_<Sanitized_Title>.md
mdl https://example.com/

# Multiple URLs, custom destination
mdl -d ~/notes https://a.example/ https://b.example/

# Pipe URLs from a file (comments and blanks are skipped)
cat urls.txt | mdl -d /tmp/out

# Pipe Markdown to another tool
mdl --stdout https://example.com/ | head

# Try Playwright then markitdown if Readability fails
mdl --fallback playwright,markitdown --image-style obsidian https://spa.example/

# Validation: unknown engines are rejected up front
mdl --fallback bogus https://example.com/
# ==> Unknown fallback engine: bogus (supported: playwright, markitdown, none)
```

## Output

Each successful run produces a Markdown file with the following structure
(unless `--no-frontmatter` is passed):

```markdown
---
title: "..."
source: "..."
clipped: "2026-05-19T12:00:00.000Z"
---

# Title

...body...
```

File names are `<YYYYMMDD-HHMMSS>_<sanitized_title>.md`. Collisions are
disambiguated with `_1`, `_2`, ...
A long title is cut so the whole file name stays within 255 UTF-8 bytes.

## X (Twitter) posts

X status pages are behind a login wall, so a plain `fetch` + Readability pass
silently returns the login prompt as if it were the article. `mdl` detects
status URLs and routes them to a dedicated engine **instead of** `primary`, using
[FxTwitter](https://github.com/FixTweet/FxTwitter)'s public JSON API.

```sh
mdl --stdout https://x.com/jack/status/20
```

```markdown
---
title: "jack (@jack) on X"
source: "https://x.com/jack/status/20"
author: "@jack"
posted: "2006-03-21T20:50:14.000Z"
clipped: "..."
---

# jack (@jack) on X

just setting up my twttr

-- [jack (@jack)](https://x.com/jack) 2006-03-21 20:50 UTC
```

A post that links somewhere gets the target expanded out of `t.co` and the
preview card appended as a quote block:

```markdown
read this <https://example.com/article>

> **An Article** -- example.com
>
> What it is about.
>
> <https://example.com/article>
```

A post that is an X Article (long-form post) is saved with its full body. The
article title becomes the document title and the `#` heading, in place of
`<name> on X`. A quoted article is expanded inside the quote block. Posts
embedded in an article are kept as links. Bold and italic text is written with
`**` and `*`, or with HTML tags where Markdown would show the marks as text
(for example `これは<strong>「大事」</strong>です`).

When the author continued the post as a thread, the posts after the requested
one follow in a `## Thread` section. Earlier posts of the thread and replies by
other people are not included. If the thread cannot be fetched, a warning goes
to stderr and the post is saved alone.

```markdown
-- [jack (@jack)](https://x.com/jack) 2006-03-21 20:50 UTC

## Thread

<next post>

-- <https://x.com/jack/status/21> 2006-03-21 21:00 UTC
```

Covered: `t.co` links expanded to their real target, mentions/hashtags as
links, photos (with alt text) and videos, polls, quoted posts, reply targets,
X Articles, threads, and the link preview card. `--image-style` applies to post media.

Matched hosts are `x.com`, `twitter.com`, `vxtwitter.com`, `fxtwitter.com`,
`fixupx.com` (plus `www.` / `mobile.`) on `/<user>/status/<id>` and
`/i/web/status/<id>`. Anything else, including X profile pages, goes through
the normal engine chain.

If the API is unreachable or the post is unavailable (deleted, protected,
suspended), the URL fails; `primary` and the fallbacks are not tried, since
they would save the login wall. Note that this sends the requested URL to a third-party service; FxTwitter
is MIT-licensed and self-hostable, and `MDL_FXTWITTER_API` overrides the API
base (default `https://api.fxtwitter.com`).

## YouTube videos

YouTube watch pages are rendered client-side, so a plain `fetch` + Readability
pass yields nothing. `mdl` detects video URLs and routes them to a dedicated
engine **instead of** `primary`. Title, channel, publish date, duration and
description come from the watch page; the transcript (captions) comes from
[yt-dlp](https://github.com/yt-dlp/yt-dlp), which must be on `$PATH`.

```sh
mdl --stdout https://www.youtube.com/watch?v=oI7gyuR4nBM
```

```markdown
# <video title>

-- <channel> · 2026-12-11 · 8:26

## Description

<video description>

## Transcript

Language: ja (auto-generated)

[0:00](https://www.youtube.com/watch?v=oI7gyuR4nBM&t=0s) <first minute of captions>

[1:01](https://www.youtube.com/watch?v=oI7gyuR4nBM&t=61s) <next minute>
```

The transcript is grouped into one paragraph per minute, each linked to its
timestamp. The track is the video's original language: a manual track if one
exists, otherwise the auto-generated one. Translated tracks are never used.

Matched forms are `/watch?v=<id>`, `/shorts/<id>`, `/live/<id>` and
`/embed/<id>` on `youtube.com` (plus `www.` / `m.` / `music.`), and
`youtu.be/<id>`. Channel, playlist and other YouTube pages go through the
normal engine chain.

Without yt-dlp (or when the video has no captions, or yt-dlp fails), the
engine prints a warning on stderr and still outputs the title and description
without a `## Transcript` section. If the watch page cannot be fetched or the
video is unplayable (private, age-gated, removed), the URL fails; `primary`
and the fallbacks are not tried. `MDL_YTDLP` overrides the yt-dlp command (default
`yt-dlp`).

## Fallback engines

| Engine       | Required                                              |
| ------------ | ----------------------------------------------------- |
| `x`          | Always available. Auto-selected for X status URLs only, instead of `primary` and fallbacks (not listable in `--fallback`) |
| `youtube`    | Page metadata always; transcript needs `yt-dlp` on `$PATH`. Auto-selected for YouTube video URLs only, instead of `primary` and fallbacks (not listable in `--fallback`) |
| `primary`    | Always available (Node 20+ `fetch`)                   |
| `playwright` | `npm i playwright` (optional dep). Chromium is downloaded on first use; `MDL_PLAYWRIGHT_AUTO_INSTALL=0` turns that off and prints the install command instead |
| `markitdown` | External CLI on `$PATH` (`pipx install markitdown`)   |
| `none`       | Sentinel to stop fallback                             |

Missing engines are detected at runtime and skipped with a warning.

## Development

```sh
npm install
npm test           # node --test
npm run test:bun   # bun test (same files, optional)
node src/cli.mjs --help
```

## License

MIT
