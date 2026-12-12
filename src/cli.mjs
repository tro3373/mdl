#!/usr/bin/env node
import { writeFile, mkdir } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as primary from './engines/primary.mjs';
import * as playwright from './engines/playwright.mjs';
import * as markitdown from './engines/markitdown.mjs';
import * as x from './engines/x.mjs';
import * as youtube from './engines/youtube.mjs';
import { buildFrontmatter } from './frontmatter.mjs';
import {
  sanitizeTitle,
  formatTimestamp,
  buildOutputPath,
  extractTitleFromMarkdown,
} from './filename.mjs';
import { VALID_IMAGE_STYLES } from './convert.mjs';

const SUPPORTED_ENGINES = ['playwright', 'markitdown', 'none'];
const ENGINE_RUNNERS = {
  x: x.run,
  youtube: youtube.run,
  primary: primary.run,
  playwright: playwright.run,
  markitdown: markitdown.run,
};

// Engines that must run before `primary` for the URLs they claim. X status
// pages return a login wall that Readability happily converts, and YouTube
// watch pages are client-rendered so Readability yields nothing; a fallback
// entry would never fire for either.
const PREFERRED_ENGINES = [
  { name: 'x', matches: x.matches },
  { name: 'youtube', matches: youtube.matches },
];

function preferredEngines(url) {
  return PREFERRED_ENGINES.filter((e) => e.matches(url)).map((e) => e.name);
}

const USAGE = `mdl: convert web pages to Markdown via Mozilla Readability + Turndown

Usage:
  mdl [options] <url> [<url> ...]
  cat urls.txt | mdl [options]

Options:
  -h, --help              Show this usage
  -d, --dst <dir>         Destination directory (default: current directory)
  --image-style <style>   default|obsidian|obsidian-nofolder|base64|noImage
  --fallback <list>       Comma-separated fallback engines tried in order if Readability fails
                          (supported: playwright, markitdown, none) default: markitdown
  --no-frontmatter        Skip YAML frontmatter
  --stdout                Print Markdown to stdout instead of saving a file
`;

function parseArgs(argv) {
  const out = {
    help: false,
    dstDir: process.cwd(),
    imageStyle: 'default',
    fallback: 'markitdown',
    frontmatter: true,
    stdout: false,
    urls: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const requireNext = (flag) => {
      const v = argv[i + 1];
      if (v === undefined) {
        process.stderr.write(`==> ${flag} requires a value\n`);
        process.exit(2);
      }
      i += 1;
      return v;
    };
    switch (a) {
      case '-h':
      case '--help':
        out.help = true;
        break;
      case '-d':
      case '--dst':
        out.dstDir = requireNext(a);
        break;
      case '--image-style':
        out.imageStyle = requireNext(a);
        break;
      case '--fallback':
        out.fallback = requireNext(a);
        break;
      case '--no-frontmatter':
        out.frontmatter = false;
        break;
      case '--stdout':
        out.stdout = true;
        break;
      default:
        out.urls.push(a);
    }
  }
  return out;
}

function validateFallback(list) {
  const items = list.split(',').map((s) => s.trim()).filter(Boolean);
  for (const e of items) {
    if (!SUPPORTED_ENGINES.includes(e)) {
      process.stderr.write(
        `==> Unknown fallback engine: ${e} (supported: ${SUPPORTED_ENGINES.join(', ')})\n`
      );
      process.exit(2);
    }
  }
  return items;
}

function validateImageStyle(style) {
  if (!VALID_IMAGE_STYLES.has(style)) {
    process.stderr.write(
      `==> Unknown image style: ${style} (supported: ${[...VALID_IMAGE_STYLES].join(', ')})\n`
    );
    process.exit(2);
  }
}

async function readStdinUrls() {
  if (process.stdin.isTTY) return [];
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

function info(msg) {
  process.stderr.write(`==> ${msg}\n`);
}

async function runEngines(url, engines, runOpts) {
  for (const name of engines) {
    if (name === 'none') return null;
    const runner = ENGINE_RUNNERS[name];
    if (!runner) {
      info(`Unknown engine: ${name}`);
      continue;
    }
    info(`Trying engine: ${name} (${url})`);
    const result = await runner({ url, ...runOpts });
    if (result && result.markdown) return result;
    info(`Engine '${name}' produced no output, falling back`);
  }
  return null;
}

function composeOutput({ result, frontmatter, url }) {
  let out = '';
  if (frontmatter) {
    out += buildFrontmatter({
      title: result.title || extractTitleFromMarkdown(result.markdown) || '',
      source: result.source || url,
      ...result.meta,
      clipped: new Date().toISOString(),
    });
  }
  out += result.markdown;
  if (!out.endsWith('\n')) out += '\n';
  return out;
}

function resolveTitle(result) {
  if (result.title) return result.title;
  const fromMd = extractTitleFromMarkdown(result.markdown);
  return fromMd || 'untitled';
}

async function handleUrl(url, opts) {
  const engines = [
    ...preferredEngines(url),
    'primary',
    ...validateFallback(opts.fallback),
  ];
  const result = await runEngines(url, engines, {
    imageStyle: opts.imageStyle,
  });
  if (!result) {
    process.stderr.write(`==> All engines failed for: ${url}\n`);
    return false;
  }

  const output = composeOutput({
    result,
    frontmatter: opts.frontmatter,
    url,
  });

  if (opts.stdout) {
    process.stdout.write(output);
    return true;
  }

  const title = sanitizeTitle(resolveTitle(result).replace(/\s+/g, '_'));
  const timestamp = formatTimestamp();
  const dst = buildOutputPath({
    dstDir: opts.dstDir,
    title,
    timestamp,
    exists: existsSync,
  });
  await writeFile(dst, output, 'utf8');
  info(`Saved: ${dst}`);
  return true;
}

async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(USAGE);
    return 0;
  }

  validateImageStyle(opts.imageStyle);
  validateFallback(opts.fallback);

  const stdinUrls = await readStdinUrls();
  const allUrls = [...opts.urls, ...stdinUrls];
  if (allUrls.length === 0) {
    process.stderr.write('==> No URL provided.\n');
    process.stderr.write(USAGE);
    return 2;
  }

  opts.dstDir = resolve(opts.dstDir);
  if (!opts.stdout && !existsSync(opts.dstDir)) {
    await mkdir(opts.dstDir, { recursive: true });
  }

  let okCount = 0;
  for (const url of allUrls) {
    const ok = await handleUrl(url, opts);
    if (ok) okCount += 1;
  }
  return okCount === allUrls.length ? 0 : 1;
}

function isInvokedAsMain() {
  const entry = process.argv[1];
  if (!entry) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entry) === selfPath;
  } catch {
    return entry === selfPath || entry.endsWith('cli.mjs');
  }
}

const isMain = isInvokedAsMain();

if (isMain) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code ?? 0),
    (err) => {
      process.stderr.write(`==> ${err?.stack || err}\n`);
      process.exit(1);
    }
  );
}
