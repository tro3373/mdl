import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { htmlToArticleMarkdown } from '../convert.mjs';

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    return null;
  }
}

// The browser revision is pinned per playwright version, so the install has to
// run through the same copy of playwright that mdl loads.
export function installArgv(resolve = createRequire(import.meta.url).resolve) {
  try {
    const cli = join(dirname(resolve('playwright/package.json')), 'cli.js');
    return [process.execPath, cli, 'install', 'chromium'];
  } catch {
    return ['npx', 'playwright', 'install', 'chromium'];
  }
}

// stdout carries the Markdown under --stdout, so the download progress goes to stderr.
function installChromium() {
  const [cmd, ...args] = installArgv();
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 2, 2] });
    p.on('exit', (code) => resolve(code === 0));
    p.on('error', () => resolve(false));
  });
}

export function autoInstallEnabled(env = process.env) {
  return env.MDL_PLAYWRIGHT_AUTO_INSTALL !== '0';
}

function isMissingBrowser(err) {
  return /Executable doesn't exist/.test(err?.message ?? '');
}

async function launch(pw, install, autoInstall) {
  const start = () => pw.chromium.launch({ headless: true });
  try {
    return await start();
  } catch (err) {
    if (!isMissingBrowser(err)) {
      process.stderr.write(`==> playwright could not start chromium: ${err.message}\n`);
      return null;
    }
  }
  const command = installArgv().join(' ');
  if (!autoInstall) {
    process.stderr.write(`==> chromium is missing, run: ${command}\n`);
    return null;
  }
  process.stderr.write(`==> chromium is missing, running: ${command}\n`);
  if (!(await install())) {
    process.stderr.write('==> chromium install failed\n');
    return null;
  }
  try {
    return await start();
  } catch (err) {
    process.stderr.write(`==> playwright could not start chromium: ${err.message}\n`);
    return null;
  }
}

export async function run({
  url,
  imageStyle,
  waitUntil = 'domcontentloaded',
  timeout = 20000,
  load = loadPlaywright,
  install = installChromium,
  autoInstall = autoInstallEnabled(),
}) {
  const pw = await load();
  if (!pw) {
    process.stderr.write('==> playwright is not installed, skipping\n');
    return null;
  }
  const browser = await launch(pw, install, autoInstall);
  if (!browser) return null;
  try {
    const ctx = await browser.newContext({ userAgent: UA });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil, timeout });
    const html = await page.content();
    const { article, body } = htmlToArticleMarkdown(html, { url, imageStyle });
    if (!body) return null;
    let md = '';
    if (article.title) md += `# ${article.title}\n\n`;
    md += body;
    return { markdown: md, title: article.title || null, source: url };
  } catch (err) {
    process.stderr.write(`==> playwright failed: ${err.message}\n`);
    return null;
  } finally {
    await browser.close().catch(() => {});
  }
}
