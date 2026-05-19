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

## Fallback engines

| Engine       | Required                                              |
| ------------ | ----------------------------------------------------- |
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
