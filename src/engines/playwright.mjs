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

export async function run({ url, imageStyle, waitUntil = 'domcontentloaded', timeout = 20000 }) {
  const pw = await loadPlaywright();
  if (!pw) {
    process.stderr.write('==> playwright is not installed, skipping\n');
    return null;
  }
  const browser = await pw.chromium.launch({ headless: true });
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
