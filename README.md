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

## X (Twitter) posts

X status pages are behind a login wall, so a plain `fetch` + Readability pass
silently returns the login prompt as if it were the article. `mdl` detects
status URLs and routes them to a dedicated engine **before** `primary`, using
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

Covered: `t.co` links expanded to their real target, mentions/hashtags as
links, photos (with alt text) and videos, polls, quoted posts, reply targets,
and the link preview card. `--image-style` applies to post media.

Matched hosts are `x.com`, `twitter.com`, `vxtwitter.com`, `fxtwitter.com`,
`fixupx.com` (plus `www.` / `mobile.`) on `/<user>/status/<id>` and
`/i/web/status/<id>`. Anything else, including X profile pages, goes through
the normal engine chain.

If the API is unreachable or the post is unavailable (deleted, protected,
suspended), the engine yields and the normal chain (`primary` -> fallbacks)
runs. Note that this sends the requested URL to a third-party service; FxTwitter
is MIT-licensed and self-hostable, and `MDL_FXTWITTER_API` overrides the API
base (default `https://api.fxtwitter.com`).

## Fallback engines

| Engine       | Required                                              |
| ------------ | ----------------------------------------------------- |
| `x`          | Always available. Auto-selected for X status URLs only, ahead of `primary` (not listable in `--fallback`) |
| `primary`    | Always available (Node 20+ `fetch`)                   |
| `playwright` | `npm i playwright` + `npx playwright install chromium` (optional dep) |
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
