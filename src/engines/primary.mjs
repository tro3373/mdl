import { htmlToArticleMarkdown } from '../convert.mjs';

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

export async function fetchHtml(url, extraHeaders = {}) {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ...extraHeaders,
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }
  return await res.text();
}

export async function run({ url, imageStyle }) {
  let html;
  try {
    html = await fetchHtml(url);
  } catch (err) {
    process.stderr.write(`==> primary fetch failed: ${err.message}\n`);
    return null;
  }
  const { article, body } = htmlToArticleMarkdown(html, { url, imageStyle });
  if (!body) return null;
  let md = '';
  if (article.title) md += `# ${article.title}\n\n`;
  md += body;
  return { markdown: md, title: article.title || null, source: url };
}
