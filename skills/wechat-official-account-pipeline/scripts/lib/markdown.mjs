import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

const md = new MarkdownIt({
  html: true,
  linkify: true,
  typographer: false,
  highlight(str, lang) {
    if (lang && hljs.getLanguage(lang)) {
      try {
        return `<pre><code class="hljs language-${lang}">${hljs.highlight(str, {
          language: lang
        }).value}</code></pre>`;
      } catch {
        return `<pre><code class="hljs">${md.utils.escapeHtml(str)}</code></pre>`;
      }
    }
    return `<pre><code class="hljs">${md.utils.escapeHtml(str)}</code></pre>`;
  }
});

const turndownService = new TurndownService({
  headingStyle: 'atx',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
  fence: '```',
  emDelimiter: '*',
  strongDelimiter: '**',
  linkStyle: 'inlined'
});

turndownService.use(gfm);
turndownService.addRule('image', {
  filter: 'img',
  replacement: (_content, node) => {
    const alt = node.alt || '图片';
    const src = (node.getAttribute?.('src') || node.src || '').trim();
    const title = (node.title || '').replace(/"/g, '\\"');
    if (!src) return '';
    return `![${alt}](${src}${title ? ` "${title}"` : ''})\n`;
  }
});

export function preprocessMarkdown(content) {
  return String(content || '')
    .replace(/^[ ]{0,3}(\*[ ]*\*[ ]*\*[\* ]*)[ \t]*$/gm, '***')
    .replace(/^[ ]{0,3}(-[ ]*-[ ]*-[- ]*)[ \t]*$/gm, '---')
    .replace(/^[ ]{0,3}(_[ ]*_[ ]*_[_ ]*)[ \t]*$/gm, '___')
    .replace(/\*\*[ \t]+\*\*/g, ' ')
    .replace(/\*{4,}/g, '')
    .replace(
      /([^\s])\*\*([+\-＋－%％~～!！?？,，.。:：;；、\\/|@#￥$^&*_=（）()【】\[\]《》〈〉「」『』“”"'`…·][^\n*]*?)\*\*/g,
      '$1**\u200B$2**'
    );
}

export function renderMarkdown(markdown) {
  return md.render(preprocessMarkdown(markdown));
}

export function stripMarkdown(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/_{1,2}([^_]+)_{1,2}/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function convertHtmlToMarkdown(html) {
  return turndownService
    .turndown(String(html || ''))
    .replace(/^([ \t]*[-*+])\s{2,}/gm, '$1 ')
    .replace(/^([ \t]*\d+\.)\s{2,}/gm, '$1 ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
