import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';

function preprocessDom(document) {
  document.querySelectorAll('pre br').forEach((br) => {
    const placeholder = document.createElement('br-keep');
    br.parentNode?.replaceChild(placeholder, br);
  });

  document.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((heading) => {
    heading.querySelectorAll('a').forEach((anchor) => {
      const fragment = document.createDocumentFragment();
      while (anchor.firstChild) fragment.appendChild(anchor.firstChild);
      anchor.parentNode?.replaceChild(fragment, anchor);
    });
  });

  document.querySelectorAll('a').forEach((anchor) => {
    const childHeading = Array.from(anchor.children).find((c) =>
      /^H[1-6]$/.test(c.nodeName)
    );
    if (childHeading) {
      anchor.parentNode?.replaceChild(childHeading, anchor);
    }
  });
}

export function extractArticleFromHtml(html, url) {
  const dom = new JSDOM(html, { url });
  preprocessDom(dom.window.document);
  const documentClone = dom.window.document.cloneNode(true);
  const article = new Readability(documentClone, {
    keepClasses: true,
    classesToPreserve: ['language-', 'lang-', 'source-', 'hljs'],
  }).parse();
  if (!article || !article.content) {
    return {
      title: dom.window.document.title || '',
      content: dom.window.document.body?.innerHTML || '',
      byline: '',
      siteName: '',
      excerpt: '',
      empty: true,
    };
  }
  return { ...article, empty: false };
}
