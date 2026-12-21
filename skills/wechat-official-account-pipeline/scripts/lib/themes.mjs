import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import YAML from 'yaml';

const MODULE_FILE = fileURLToPath(import.meta.url);
const MODULE_DIR = path.dirname(MODULE_FILE);
const PROJECT_ROOT = path.resolve(MODULE_DIR, '../..');
const DEFAULT_THEME_DIR = path.join(PROJECT_ROOT, 'themes');
const CJK_PUNCTUATION_PATTERN = /^\s*([：；，。！？、:])(.*)$/s;

let themeCatalogCache = null;

function normalizeThemeDefinition(rawTheme, sourceName) {
  if (!rawTheme?.name || !rawTheme?.styles) {
    throw new Error(`主题 ${sourceName} 缺少 name 或 styles`);
  }
  return {
    name: rawTheme.name,
    description: rawTheme.description || rawTheme.name,
    styles: rawTheme.styles
  };
}

export async function loadThemeCatalog(themeDir = DEFAULT_THEME_DIR) {
  if (themeCatalogCache && themeCatalogCache.themeDir === themeDir) {
    return themeCatalogCache.catalog;
  }

  const entries = await fs.readdir(themeDir, { withFileTypes: true });
  const catalog = new Map();

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith('.yaml') && !entry.name.endsWith('.yml')) continue;
    const themePath = path.join(themeDir, entry.name);
    const raw = await fs.readFile(themePath, 'utf8');
    const parsed = YAML.parse(raw);
    const normalized = normalizeThemeDefinition(parsed, entry.name);
    catalog.set(normalized.name, normalized);
  }

  themeCatalogCache = { themeDir, catalog };
  return catalog;
}

export async function listThemes(themeDir = DEFAULT_THEME_DIR) {
  const catalog = await loadThemeCatalog(themeDir);
  return [...catalog.keys()].sort();
}

async function getThemeDefinition(themeName = 'default', themeDir = DEFAULT_THEME_DIR) {
  const catalog = await loadThemeCatalog(themeDir);
  const theme = catalog.get(themeName);
  if (!theme) {
    const available = [...catalog.keys()].sort().join(', ');
    throw new Error(`找不到主题 ${themeName}。可用主题: ${available}`);
  }
  return theme;
}

function applyStyle($elements, style) {
  if (!style) return;
  $elements.each((_, element) => {
    const current = element.attribs.style ? `${element.attribs.style};` : '';
    element.attribs.style = `${current}${style}`;
  });
}

function isWhitespaceNode(node) {
  return node.type === 'text' && !String(node.data || '').trim();
}

function isBreakNode(node) {
  return node.type === 'tag' && node.name === 'br';
}

function isImageNode(node) {
  return node.type === 'tag' && node.name === 'img';
}

function isImageLinkNode($, node) {
  if (node.type !== 'tag' || node.name !== 'a') return false;
  const meaningfulChildren = $(node)
    .contents()
    .toArray()
    .filter((child) => !isWhitespaceNode(child) && !isBreakNode(child));
  return meaningfulChildren.length === 1 && isImageNode(meaningfulChildren[0]);
}

function imageOnlyParagraph($, paragraph) {
  const meaningfulChildren = $(paragraph)
    .contents()
    .toArray()
    .filter((child) => !isWhitespaceNode(child) && !isBreakNode(child));

  if (meaningfulChildren.length === 0) return false;
  return meaningfulChildren.every((node) => isImageNode(node) || isImageLinkNode($, node));
}

function collectImageHtml($, paragraph) {
  return $(paragraph)
    .find('img')
    .toArray()
    .map((image) => $.html(image));
}

function buildImageGridTable(imageHtmlList) {
  const cells = imageHtmlList
    .map(
      (imageHtml) =>
        `<td style="padding:0 4px;vertical-align:top;border:none !important;background:transparent !important;">${imageHtml}</td>`
    )
    .join('');
  return `<table data-role="image-grid" style="width:100%;border-collapse:collapse;margin:16px 0;border:none !important;background:transparent !important;"><tbody><tr style="border:none !important;background:transparent !important;">${cells}</tr></tbody></table>`;
}

function convertImageRunsToTables($) {
  const paragraphs = $('p').toArray();
  const processed = new Set();

  for (const paragraph of paragraphs) {
    if (processed.has(paragraph) || !imageOnlyParagraph($, paragraph)) continue;

    const run = [paragraph];
    processed.add(paragraph);

    let cursor = $(paragraph).next();
    while (cursor.length && cursor[0].tagName === 'p' && imageOnlyParagraph($, cursor[0])) {
      run.push(cursor[0]);
      processed.add(cursor[0]);
      cursor = cursor.next();
    }

    if (run.length < 2) continue;

    const imageHtmlList = run.flatMap((item) => collectImageHtml($, item));
    $(run[0]).replaceWith(buildImageGridTable(imageHtmlList));
    run.slice(1).forEach((item) => $(item).remove());
  }
}

function flattenListParagraphs($) {
  $('li > p').each((_, paragraph) => {
    const span = $('<span></span>');
    const style = $(paragraph).attr('style');
    if (style) span.attr('style', style);
    span.html($(paragraph).html());
    $(paragraph).replaceWith(span);
  });
}

function appendStyleIfMissing(currentStyle, property, value) {
  if (!value || currentStyle.includes(`${property}:`)) return currentStyle;
  return `${currentStyle}${currentStyle && !currentStyle.trim().endsWith(';') ? ';' : ''}${property}:${value};`;
}

function extractStyleValue(style, property) {
  const escapedProperty = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(style || '').match(new RegExp(`${escapedProperty}\\s*:\\s*([^;]+);?`, 'i'));
  return match?.[1]?.trim() || '';
}

function forceTextInheritance($, containerStyle) {
  const fontFamily = extractStyleValue(containerStyle, 'font-family');
  const fontSize = extractStyleValue(containerStyle, 'font-size');
  const color = extractStyleValue(containerStyle, 'color');
  const lineHeight = extractStyleValue(containerStyle, 'line-height');

  $('p, li, h1, h2, h3, h4, h5, h6, blockquote, span').each((_, node) => {
    if (node.name === 'span' && $(node).closest('pre, code').length) return;
    let style = $(node).attr('style') || '';
    style = appendStyleIfMissing(style, 'font-family', fontFamily);
    style = appendStyleIfMissing(style, 'line-height', lineHeight);
    if (['p', 'li', 'blockquote', 'span'].includes(node.name)) {
      style = appendStyleIfMissing(style, 'font-size', fontSize);
    }
    style = appendStyleIfMissing(style, 'color', color);
    if (style) {
      $(node).attr('style', style);
    }
  });
}

function attachCjkPunctuationToInlineNodes($) {
  $('strong, b, em, span, a, code').each((_, node) => {
    if ($(node).closest('pre').length) return;
    const next = node.next;
    if (!next || next.type !== 'text') return;
    const text = next.data || '';
    const match = text.match(CJK_PUNCTUATION_PATTERN);
    if (!match) return;

    $(node).append(match[1]);
    next.data = match[2] || '';
    if (!next.data) {
      $(next).remove();
    }
  });
}

function restoreListMarkers($) {
  $('ul').each((_, ul) => {
    applyStyle($(ul), 'list-style-type:disc !important;list-style-position:outside;');
  });
  $('ol').each((_, ol) => {
    applyStyle($(ol), 'list-style-type:decimal !important;list-style-position:outside;');
  });
}

function enforceImageGridStyles($) {
  $('table[data-role="image-grid"]').each((_, table) => {
    $(table).find('td').attr(
      'style',
      'padding:0 4px;vertical-align:top;border:none !important;background:transparent !important;'
    );
    $(table).find('img').each((_, image) => {
      const current = $(image).attr('style') || '';
      $(image).attr(
        'style',
        `${current};width:100% !important;max-width:100%;height:auto;display:block;margin:0 auto !important;box-sizing:border-box;`
      );
    });
  });
}

export async function styleWechatHtml(rawHtml, title, options = {}) {
  const { themeName = 'default', themeDir = DEFAULT_THEME_DIR } = options;
  const theme = await getThemeDefinition(themeName, themeDir);
  const $ = cheerio.load(`<section data-role="article">${rawHtml}</section>`, {
    decodeEntities: false
  });

  convertImageRunsToTables($);

  const sectionStyle = theme.styles.section || theme.styles.container || '';
  $('section[data-role="article"]').attr('style', sectionStyle);
  applyStyle($('p'), theme.styles.p);
  applyStyle($('h1'), theme.styles.h1);
  applyStyle($('h2'), theme.styles.h2);
  applyStyle($('h3'), theme.styles.h3);
  applyStyle($('h4'), theme.styles.h4);
  applyStyle($('h5'), theme.styles.h5);
  applyStyle($('h6'), theme.styles.h6);
  applyStyle($('blockquote'), theme.styles.blockquote);
  applyStyle($('ul'), theme.styles.ul);
  applyStyle($('ol'), theme.styles.ol);
  applyStyle($('li'), theme.styles.li);
  applyStyle($('a'), theme.styles.a);
  applyStyle($('img'), theme.styles.img);
  applyStyle($('pre'), theme.styles.pre);
  applyStyle($('pre code'), theme.styles.preCode);
  applyStyle($('p code, li code, blockquote code'), theme.styles.inlineCode || theme.styles.code);
  applyStyle($('strong'), theme.styles.strong);
  applyStyle($('em'), theme.styles.em);
  applyStyle($('table'), theme.styles.table);
  applyStyle($('th'), theme.styles.th);
  applyStyle($('td'), theme.styles.td);
  applyStyle($('tr'), theme.styles.tr);
  applyStyle($('hr'), theme.styles.hr);

  flattenListParagraphs($);
  restoreListMarkers($);
  forceTextInheritance($, sectionStyle);
  attachCjkPunctuationToInlineNodes($);
  enforceImageGridStyles($);

  $('img').each((_, image) => {
    const alt = image.attribs.alt || title || '文章配图';
    image.attribs.alt = alt;
  });

  let outputHtml = $('section[data-role="article"]').toString();
  outputHtml = outputHtml.replace(/(<\/(?:strong|b|em|span|a|code)>)\s*([：；，。！？、])/g, '$1\u2060$2');
  return outputHtml;
}
