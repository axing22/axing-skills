#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as cheerio from 'cheerio';
import YAML from 'yaml';
import { convertHtmlToMarkdown } from './wechat_draft_pipeline.mjs';

const SCRIPT_FILE = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(SCRIPT_FILE);
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');
const DEFAULT_OUTPUT_DIR = path.join(PROJECT_ROOT, 'out', 'archive');
const accountName = () => process.env.WECHAT_ACCOUNT_NAME || '我的公众号';

function loadEnvFile(filePath = path.join(PROJECT_ROOT, '.env')) {
  try {
    const raw = readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const separatorIndex = trimmed.indexOf('=');
      if (separatorIndex <= 0) continue;
      const key = trimmed.slice(0, separatorIndex).trim();
      let value = trimmed.slice(separatorIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = value;
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }
}

export function printHelp() {
  console.log(`微信公众号已发布文章同步

用法:
  node scripts/wechat_article_sync.mjs --limit 20

参数:
  --source       同步来源：auto / published / material / draft，默认 published
  --limit        最多同步多少篇单篇文章，默认 20
  --offset       从公众号发布列表的第几个群发记录开始，默认 0
  --page-size    每次请求多少条群发记录，默认 20，最大 20
  --output-dir   Markdown 输出目录，默认写入 out/archive
  --index-file   索引文件路径，默认 <output-dir>/公众号文章索引.md
  --dry-run      只拉取列表并打印标题，不写文件
  --overwrite    覆盖已存在的 Markdown 文件
  --help         显示帮助

环境变量:
  WECHAT_APP_ID
  WECHAT_APP_SECRET
`);
}

export function parseArgs(argv) {
  const args = {
    source: 'published',
    limit: 20,
    offset: 0,
    pageSize: 20,
    outputDir: DEFAULT_OUTPUT_DIR,
    dryRun: false,
    overwrite: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) {
      throw new Error(`不支持的位置参数: ${token}`);
    }

    const key = token.slice(2);
    if (key === 'dry-run' || key === 'overwrite' || key === 'help') {
      args[toCamelCase(key)] = true;
      continue;
    }

    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`参数 ${token} 缺少值`);
    }

    switch (key) {
      case 'source':
        if (!['auto', 'published', 'material', 'draft'].includes(value)) {
          throw new Error('参数 source 只支持 auto / published / material / draft');
        }
        args.source = value;
        break;
      case 'limit':
        args.limit = parsePositiveInteger(value, key);
        break;
      case 'offset':
        args.offset = parseNonNegativeInteger(value, key);
        break;
      case 'page-size':
        args.pageSize = Math.min(parsePositiveInteger(value, key), 20);
        break;
      case 'output-dir':
        args.outputDir = resolveInputPath(value);
        break;
      case 'index-file':
        args.indexFile = resolveInputPath(value);
        break;
      default:
        throw new Error(`未知参数: ${token}`);
    }

    index += 1;
  }

  if (!args.indexFile) {
    args.indexFile = path.join(args.outputDir, '公众号文章索引.md');
  }

  return args;
}

function parsePositiveInteger(value, name) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw new Error(`参数 ${name} 必须是正整数`);
  }
  return number;
}

function parseNonNegativeInteger(value, name) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) {
    throw new Error(`参数 ${name} 必须是非负整数`);
  }
  return number;
}

function toCamelCase(value) {
  return value.replace(/-([a-z])/g, (_, char) => char.toUpperCase());
}

function resolveInputPath(inputPath) {
  if (!inputPath) return null;
  return path.isAbsolute(inputPath) ? inputPath : path.resolve(process.cwd(), inputPath);
}

async function fetchWechatJson(url, init = {}) {
  const response = await fetch(url, init);
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(`微信接口 HTTP 错误 ${response.status}`);
  }
  if (typeof payload.errcode === 'number' && payload.errcode !== 0) {
    throw new Error(`微信接口报错 ${payload.errcode}`);
  }
  return payload;
}

async function getAccessToken() {
  if (process.env.WECHAT_ACCESS_TOKEN) {
    return process.env.WECHAT_ACCESS_TOKEN;
  }

  const appId = process.env.WECHAT_APP_ID;
  const appSecret = process.env.WECHAT_APP_SECRET;
  if (!appId || !appSecret) {
    throw new Error('缺少 WECHAT_APP_ID 或 WECHAT_APP_SECRET');
  }

  const url =
    `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(appId)}` +
    `&secret=${encodeURIComponent(appSecret)}`;
  const payload = await fetchWechatJson(url);
  if (!payload.access_token) {
    throw new Error(`获取 access_token 失败`);
  }
  return payload.access_token;
}

async function batchGetPublished(accessToken, { offset, count, noContent = false }) {
  const url = `https://api.weixin.qq.com/cgi-bin/freepublish/batchget?access_token=${encodeURIComponent(accessToken)}`;
  return fetchWechatJson(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify({
      offset,
      count,
      no_content: noContent ? 1 : 0
    })
  });
}

async function getPublishedArticle(accessToken, articleId) {
  const url = `https://api.weixin.qq.com/cgi-bin/freepublish/getarticle?access_token=${encodeURIComponent(accessToken)}`;
  return fetchWechatJson(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify({
      article_id: articleId
    })
  });
}

async function batchGetMaterialArticles(accessToken, { offset, count }) {
  const url = `https://api.weixin.qq.com/cgi-bin/material/batchget_material?access_token=${encodeURIComponent(accessToken)}`;
  return fetchWechatJson(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify({
      type: 'news',
      offset,
      count
    })
  });
}

async function batchGetDraftArticles(accessToken, { offset, count }) {
  const url = `https://api.weixin.qq.com/cgi-bin/draft/batchget?access_token=${encodeURIComponent(accessToken)}`;
  return fetchWechatJson(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify({
      offset,
      count,
      no_content: 0
    })
  });
}

function getNewsItems(payload) {
  return payload?.content?.news_item || payload?.news_item || [];
}

function decodeEscapedText(text) {
  if (typeof text !== 'string' || !/\\u[0-9a-fA-F]{4}/.test(text)) {
    return text || '';
  }

  return text
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

export function normalizeArticleRecord(item, newsItem, position = 0, sourceType = 'published') {
  const createTime = newsItem.create_time || item.create_time || null;
  const updateTime = newsItem.update_time || item.update_time || null;
  const publishTime = newsItem.publish_time || item.publish_time || updateTime || createTime || null;

  return {
    sourceType,
    articleId: item.article_id || newsItem.article_id || '',
    mediaId: item.media_id || newsItem.media_id || '',
    position,
    title: decodeEscapedText(newsItem.title),
    author: decodeEscapedText(newsItem.author),
    digest: decodeEscapedText(newsItem.digest),
    content: decodeEscapedText(newsItem.content),
    contentSourceUrl: newsItem.content_source_url || '',
    url: newsItem.url || newsItem.content_url || '',
    thumbUrl: newsItem.thumb_url || '',
    createTime,
    updateTime,
    publishTime
  };
}

async function expandPublishedItem(accessToken, item) {
  let newsItems = getNewsItems(item);
  if ((!newsItems || newsItems.length === 0) && item.article_id) {
    const detail = await getPublishedArticle(accessToken, item.article_id);
    newsItems = getNewsItems(detail);
  }

  return newsItems.map((newsItem, index) => normalizeArticleRecord(item, newsItem, index, 'published'));
}

async function collectPublishedArticles(accessToken, { limit, offset, pageSize }) {
  const articles = [];
  let currentOffset = offset;

  while (articles.length < limit) {
    const count = Math.min(pageSize, limit - articles.length);
    const payload = await batchGetPublished(accessToken, {
      offset: currentOffset,
      count,
      noContent: false
    });

    const items = payload.item || [];
    if (items.length === 0) break;

    for (const item of items) {
      const expanded = await expandPublishedItem(accessToken, item);
      for (const article of expanded) {
        articles.push(article);
        if (articles.length >= limit) break;
      }
      if (articles.length >= limit) break;
    }

    currentOffset += items.length;
    if (payload.total_count && currentOffset >= payload.total_count) break;
    if (items.length < count) break;
  }

  return articles;
}

async function collectContainerArticles(accessToken, { limit, offset, pageSize }, sourceType) {
  const articles = [];
  let currentOffset = offset;
  const fetchBatch = sourceType === 'draft' ? batchGetDraftArticles : batchGetMaterialArticles;

  while (articles.length < limit) {
    const count = Math.min(pageSize, limit - articles.length);
    const payload = await fetchBatch(accessToken, {
      offset: currentOffset,
      count
    });

    const items = payload.item || [];
    if (items.length === 0) break;

    for (const item of items) {
      const newsItems = getNewsItems(item);
      for (const [index, newsItem] of newsItems.entries()) {
        articles.push(normalizeArticleRecord(item, newsItem, index, sourceType));
        if (articles.length >= limit) break;
      }
      if (articles.length >= limit) break;
    }

    currentOffset += items.length;
    if (payload.total_count && currentOffset >= payload.total_count) break;
    if (items.length < count) break;
  }

  return articles;
}

function isUnauthorizedApiError(error) {
  return /48001/.test(error?.message || '');
}

async function collectArticles(accessToken, args) {
  if (args.source === 'published') {
    return collectPublishedArticles(accessToken, args);
  }
  if (args.source === 'material') {
    return collectContainerArticles(accessToken, args, 'material');
  }
  if (args.source === 'draft') {
    return collectContainerArticles(accessToken, args, 'draft');
  }

  try {
    const published = await collectPublishedArticles(accessToken, args);
    if (published.length > 0) return published;
  } catch (error) {
    if (!isUnauthorizedApiError(error)) throw error;
    console.warn('提示: 当前公众号没有 freepublish 已发布文章接口权限，降级尝试永久图文素材。');
  }

  const material = await collectContainerArticles(accessToken, args, 'material');
  if (material.length >= args.limit) return material;

  if (material.length === 0) {
    console.warn('提示: 永久图文素材为空，降级尝试草稿箱。');
  } else {
    console.warn(`提示: 永久图文素材只有 ${material.length} 篇，继续补拉草稿箱。`);
  }

  const draft = await collectContainerArticles(
    accessToken,
    {
      ...args,
      limit: args.limit - material.length
    },
    'draft'
  );
  return [...material, ...draft];
}

export function sanitizeFileName(name) {
  const safe = String(name || 'untitled')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(safe || 'untitled').slice(0, 80).join('');
}

function formatTimestamp(timestamp) {
  if (!timestamp) return '';
  const date = new Date(Number(timestamp) * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatDate(timestamp) {
  const formatted = formatTimestamp(timestamp);
  return formatted ? formatted.slice(0, 10) : 'unknown-date';
}

function normalizeWechatHtml(html) {
  const $ = cheerio.load(decodeEscapedText(html), { decodeEntities: false });

  $('script, style, iframe').remove();
  $('img').each((_, image) => {
    const $image = $(image);
    const dataSrc = $image.attr('data-src') || $image.attr('data-original-src');
    const src = $image.attr('src') || '';
    if (dataSrc && (!src || src.startsWith('data:'))) {
      $image.attr('src', dataSrc);
    }
  });

  return $.root().html() || html || '';
}

function buildFrontmatter(record) {
  const sourceNameByType = {
    published: '微信公众号已发布文章',
    material: '微信公众号永久图文素材',
    draft: '微信公众号草稿'
  };

  return {
    title: record.title,
    source: sourceNameByType[record.sourceType] || '微信公众号',
    account: accountName(),
    source_type: record.sourceType,
    article_id: record.articleId || undefined,
    media_id: record.mediaId || undefined,
    article_url: record.url || undefined,
    content_source_url: record.contentSourceUrl || undefined,
    author: record.author || undefined,
    digest: record.digest || undefined,
    published_at: formatTimestamp(record.publishTime) || undefined,
    updated_at: formatTimestamp(record.updateTime) || undefined,
    tags: ['公众号', accountName()]
  };
}

export function articleToMarkdownDocument(record) {
  const frontmatter = YAML.stringify(buildFrontmatter(record)).trim();
  const normalizedHtml = normalizeWechatHtml(record.content);
  const body = normalizedHtml.trim()
    ? convertHtmlToMarkdown(normalizedHtml).trim()
    : '> 正文为空，可能是微信接口没有返回正文内容。';

  const heading = body.startsWith('# ') ? body : `# ${record.title}\n\n${body}`;
  return `---\n${frontmatter}\n---\n\n${heading}\n`;
}

function getArticleFileName(record, seenFileNames) {
  const datePrefix = formatDate(record.publishTime || record.updateTime || record.createTime);
  const title = sanitizeFileName(record.title);
  const sourcePrefix =
    record.sourceType === 'draft' ? '草稿_' : record.sourceType === 'material' ? '素材_' : '';
  const suffix = record.position > 0 ? `-${String(record.position + 1).padStart(2, '0')}` : '';
  let fileName = `${datePrefix}_${sourcePrefix}${title}${suffix}.md`;
  let counter = 2;
  while (seenFileNames.has(fileName)) {
    fileName = `${datePrefix}_${title}${suffix}-${counter}.md`;
    counter += 1;
  }
  seenFileNames.add(fileName);
  return fileName;
}

async function writeArticleFiles(articles, { outputDir, overwrite }) {
  await fs.mkdir(outputDir, { recursive: true });
  const seenFileNames = new Set();
  const written = [];

  for (const article of articles) {
    const fileName = getArticleFileName(article, seenFileNames);
    const outputPath = path.join(outputDir, fileName);
    if (!overwrite && existsSync(outputPath)) {
      written.push({ ...article, fileName, outputPath, skipped: true });
      continue;
    }

    await fs.writeFile(outputPath, articleToMarkdownDocument(article), 'utf8');
    written.push({ ...article, fileName, outputPath, skipped: false });
  }

  return written;
}

async function writeIndexFile(records, { outputDir, indexFile }) {
  const lines = [
    '---',
    YAML.stringify({
      title: '公众号文章索引',
      source: '微信公众号',
      account: accountName(),
      updated_at: new Date().toISOString(),
      tags: ['公众号', accountName(), '索引']
    }).trim(),
    '---',
    '',
    '# 公众号文章索引',
    '',
    '| 日期 | 来源 | 标题 | 原文 | 本地笔记 |',
    '| --- | --- | --- | --- | --- |'
  ];

  for (const record of records) {
    const relativePath = path.relative(outputDir, record.outputPath);
    const date = formatDate(record.publishTime || record.updateTime || record.createTime);
    const sourceLink = record.url ? `[原文](${record.url})` : '';
    lines.push(
      `| ${date} | ${record.sourceType} | ${record.title} | ${sourceLink} | [笔记](${relativePath}) |`
    );
  }

  await fs.mkdir(path.dirname(indexFile), { recursive: true });
  await fs.writeFile(indexFile, `${lines.join('\n')}\n`, 'utf8');
}

async function run() {
  loadEnvFile();
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const accessToken = await getAccessToken();
  const articles = await collectArticles(accessToken, args);

  if (args.dryRun) {
    console.log(`拉取到 ${articles.length} 篇文章:`);
    for (const article of articles) {
      const date = formatDate(article.publishTime || article.updateTime || article.createTime);
      console.log(`- ${date} [${article.sourceType}] ${article.title}`);
    }
    return;
  }

  const written = await writeArticleFiles(articles, args);
  await writeIndexFile(written, args);

  const createdCount = written.filter((item) => !item.skipped).length;
  const skippedCount = written.length - createdCount;
  console.log(`同步完成: ${createdCount} 篇新写入，${skippedCount} 篇已存在跳过。`);
  console.log(`输出目录: ${args.outputDir}`);
  console.log(`索引文件: ${args.indexFile}`);
}

const isCliEntry =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCliEntry) {
  run().catch((error) => {
    console.error(`[wechat_article_sync] ${error.message}`);
    process.exitCode = 1;
  });
}
