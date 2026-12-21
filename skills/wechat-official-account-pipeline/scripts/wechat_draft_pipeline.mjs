#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as cheerio from 'cheerio';
import YAML from 'yaml';
import {
  convertHtmlToMarkdown,
  renderMarkdown as renderMarkdownCore,
  stripMarkdown as stripMarkdownCore
} from './lib/markdown.mjs';
import { styleWechatHtml as styleWechatHtmlCore } from './lib/themes.mjs';
import {
  applyImageManifestToMarkdown as applyImageManifestToMarkdownCore,
  buildImagePlanPayload as buildImagePlanPayloadCore,
  normalizeImagePlan as normalizeImagePlanCore,
  stripImageSlotMarkers as stripImageSlotMarkersCore
} from './lib/image-plan.mjs';

export { convertHtmlToMarkdown };

const SCRIPT_FILE = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(SCRIPT_FILE);
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');
const DEFAULT_THEME_DIR = path.join(PROJECT_ROOT, 'themes');
const DEFAULT_ACCOUNTS_DIR = path.join(
  os.homedir(),
  '.config',
  'wechat-official-account-pipeline',
  'accounts'
);
const IMAGE_SLOT_PATTERN = /<!--\s*IMAGE_SLOT:([a-z0-9-]+)\s*-->/gi;
const ACCOUNT_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

const WRITING_STYLE_GUIDE = [
  '使用清晰、自然的中文，按用户提供的受众、语气和素材组织文章。',
  '不得虚构个人身份、亲测经历、案例、具体数字、收益或引语。',
  '缺失事实应明确标注待核验；建议与已验证事实分开表述。',
  '先找中心论点。用可查的事实解释判断，交代适用边界，最后回扣观点并给出一个具体动作。',
  '缺少证据时收窄主张。不要声称模型已经打开过链接或实际体验过产品。',
  '需要教程时给出可复制的步骤；避免空话和重复铺垫。'
].join('\n');

const IMAGE_PLAN_ITEM_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', minLength: 1 },
    alt: { type: 'string', minLength: 1 },
    prompt: { type: 'string', minLength: 1 },
    aspect_ratio: { type: 'string', minLength: 1 },
    placement: { type: 'string', minLength: 1 }
  },
  required: ['id', 'alt', 'prompt', 'aspect_ratio', 'placement'],
  additionalProperties: false
};

const COVER_PROMPT_SCHEMA = {
  type: 'object',
  properties: {
    prompt: { type: 'string', minLength: 1 },
    aspect_ratio: { type: 'string', minLength: 1 },
    text_overlay: { type: 'string', minLength: 1 }
  },
  required: ['prompt', 'aspect_ratio', 'text_overlay'],
  additionalProperties: false
};

const ARTICLE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1 },
    summary: { type: 'string', minLength: 1 },
    markdown: { type: 'string', minLength: 1 },
    cover_prompt: COVER_PROMPT_SCHEMA,
    image_plan: {
      type: 'array',
      items: IMAGE_PLAN_ITEM_SCHEMA
    }
  },
  required: ['title', 'summary', 'markdown', 'cover_prompt', 'image_plan'],
  additionalProperties: false
};

let themeCatalogCache = null;

function resolveInputPath(inputPath) {
  if (!inputPath) return null;
  return path.isAbsolute(inputPath) ? inputPath : path.resolve(process.cwd(), inputPath);
}

export function parseEnvContent(raw) {
  const values = {};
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
    values[key] = value;
  }
  return values;
}

export function loadEnvFile(filePath = path.join(PROJECT_ROOT, '.env')) {
  try {
    const raw = readFileSync(filePath, 'utf8');
    for (const [key, value] of Object.entries(parseEnvContent(raw))) {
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
  console.log(`公众号草稿管道

用法:
  node scripts/wechat_draft_pipeline.mjs --title "标题" --markdown-file /abs/article.md --render-only --output-html out/article.html

从标题 / 口述生成 Markdown + 图片计划:
  node scripts/wechat_draft_pipeline.mjs --title "标题" --brain-dump-file /abs/brain-dump.txt --output-markdown /abs/article.md --output-image-plan /abs/article.images.json --generate-only

套用外部生图结果后渲染:
  node scripts/wechat_draft_pipeline.mjs --title "标题" --markdown-file /abs/article.md --image-plan-file /abs/article.images.json --image-manifest-file /abs/image-manifest.json --theme focus-green --render-only --output-html /abs/article.html

额外命令:
  node scripts/wechat_draft_pipeline.mjs --list-themes
  node scripts/wechat_draft_pipeline.mjs --list-accounts

参数:
  --title               文章标题
  --markdown-file       Markdown 文件绝对路径或相对路径
  --html-file           HTML / 富文本导出的文件，会先转成 Markdown
  --richtext-file       --html-file 的别名
  --brain-dump          口述整理文本
  --brain-dump-file     口述整理文件
  --cover-image         封面图路径；发布到草稿时必填，也可由 image-manifest 提供
  --author              作者名，可选
  --digest              摘要，可选
  --content-source-url  阅读原文链接，可选
  --theme               主题名称，默认 default
  --list-themes         列出可用主题
  --account             存入一个账号的草稿箱，例如 ai-account-1
  --accounts            存入多个账号的草稿箱，英文逗号分隔；default 代表当前 .env
  --accounts-dir        账号配置目录，默认 ~/.config/wechat-official-account-pipeline/accounts
  --list-accounts       列出账号及配置状态，不显示 AppID 或 AppSecret
  --image-plan-file     读取图片提示词计划 JSON
  --image-manifest-file 读取外部生图结果 JSON
  --output-markdown     输出 Markdown 文件，可选
  --output-image-plan   输出图片提示词计划 JSON，可选
  --generate-only       只生成 Markdown / 图片计划，不继续渲染或发布
  --output-html         输出 HTML 文件，可选
  --render-only         仅渲染，不调用微信接口
  --article-type        草稿类型：news（图文消息，默认）或 newspic（图片消息/贴图）
  --images              贴图图片路径，英文逗号分隔，按顺序排列，首图即封面
  --image-dir           贴图图片目录，按文件名自然排序后取全部图片
  --update-media-id     更新已有草稿（draft/update）而不是新建，值为草稿 media_id
  --save-draft          实际上传素材并新建或更新草稿，不发表
  --dry-run             打印模拟请求体，不上传或写入微信
  --help                显示帮助

留言默认:
  need_open_comment=1（开启留言）、only_fans_can_comment=0（所有人可留言）。
  可用环境变量 WECHAT_NEED_OPEN_COMMENT / WECHAT_ONLY_FANS_CAN_COMMENT 覆盖。
  注意：「自动精选留言」和正文里的「位置」官方草稿接口都不支持，
  贴图的纯文本正文会被微信剥掉位置标签，只能在公众号后台手动补。

贴图（newspic）示例:
  node scripts/wechat_draft_pipeline.mjs --article-type newspic --account my-account \\
    --title "标题" --markdown-file /abs/caption.md --image-dir /abs/images --dry-run
`);
}

export function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) {
      throw new Error(`不支持的位置参数: ${token}`);
    }
    const key = token.slice(2);
    if (
      key === 'save-draft' ||
      key === 'render-only' ||
      key === 'generate-only' ||
      key === 'help' ||
      key === 'list-themes' ||
      key === 'list-accounts' ||
      key === 'dry-run'
    ) {
      args[key] = true;
      continue;
    }
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`参数 ${token} 缺少值`);
    }
    args[key] = value;
    index += 1;
  }
  return args;
}

function resolveAccountsDir(args = {}, env = process.env) {
  return resolveInputPath(args['accounts-dir'] || env.WECHAT_ACCOUNTS_DIR || DEFAULT_ACCOUNTS_DIR);
}

export function resolveAccountSlugs(args = {}) {
  if (args.account && args.accounts) {
    throw new Error('--account 和 --accounts 不能同时使用');
  }
  const raw = args.account || args.accounts || '';
  if (!raw.trim()) return ['default'];

  const slugs = [...new Set(raw.split(',').map((item) => item.trim()).filter(Boolean))];
  if (slugs.length === 0) {
    throw new Error('账号列表不能为空');
  }
  for (const slug of slugs) {
    if (slug !== 'default' && !ACCOUNT_SLUG_PATTERN.test(slug)) {
      throw new Error(`账号标识不合法: ${slug}；只允许小写字母、数字、下划线和连字符`);
    }
  }
  return slugs;
}

function accountReadiness(config) {
  return ['WECHAT_APP_ID', 'WECHAT_APP_SECRET'].filter((key) => !config[key]);
}

export async function loadAccountProfile(
  slug,
  { accountsDir = DEFAULT_ACCOUNTS_DIR, env = process.env } = {}
) {
  if (slug === 'default') {
    const config = { ...env };
    return {
      slug,
      name: config.WECHAT_ACCOUNT_NAME || 'default',
      config,
      missing: accountReadiness(config)
    };
  }

  if (!ACCOUNT_SLUG_PATTERN.test(slug)) {
    throw new Error(`账号标识不合法: ${slug}`);
  }
  const profilePath = path.join(accountsDir, `${slug}.env`);
  let raw;
  try {
    raw = await fs.readFile(profilePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(`找不到账号配置 ${slug}: ${profilePath}`);
    }
    throw error;
  }

  const profile = parseEnvContent(raw);
  const config = {
    ...env,
    ...profile,
    WECHAT_APP_ID: profile.WECHAT_APP_ID || '',
    WECHAT_APP_SECRET: profile.WECHAT_APP_SECRET || '',
    WECHAT_ACCESS_TOKEN: profile.WECHAT_ACCESS_TOKEN || ''
  };
  return {
    slug,
    name: profile.WECHAT_ACCOUNT_NAME || slug,
    config,
    missing: accountReadiness(config)
  };
}

export async function listAccountProfiles(
  { accountsDir = DEFAULT_ACCOUNTS_DIR, env = process.env } = {}
) {
  const profiles = [];
  const current = await loadAccountProfile('default', { accountsDir, env });
  profiles.push({
    account: current.slug,
    name: current.name,
    ready: current.missing.length === 0,
    missing: current.missing
  });

  let entries = [];
  try {
    entries = await fs.readdir(accountsDir, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isFile() || !entry.name.endsWith('.env')) continue;
    const slug = entry.name.slice(0, -4);
    if (slug === 'default' || !ACCOUNT_SLUG_PATTERN.test(slug)) continue;
    const profile = await loadAccountProfile(slug, { accountsDir, env });
    profiles.push({
      account: profile.slug,
      name: profile.name,
      ready: profile.missing.length === 0,
      missing: profile.missing
    });
  }
  return profiles;
}

export async function publishToAccounts(accountSlugs, publishFn) {
  const results = [];
  for (const account of accountSlugs) {
    try {
      const result = await publishFn(account);
      results.push({ account, ok: true, ...result });
    } catch (error) {
      results.push({ account, ok: false, error: error.message });
    }
  }
  return results;
}

export function clipText(text, maxLength) {
  return Array.from(text || '').slice(0, maxLength).join('');
}

export function stripMarkdown(markdown) {
  return stripMarkdownCore(markdown);
}

function guessMimeType(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  switch (extension) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.gif':
      return 'image/gif';
    case '.webp':
      return 'image/webp';
    case '.bmp':
      return 'image/bmp';
    default:
      return 'application/octet-stream';
  }
}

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

async function fetchModelJson(url, init = {}, fetchImpl = fetch) {
  const response = await fetchImpl(url, init);
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(`模型请求失败 HTTP ${response.status}`);
  }
  return payload;
}

export async function getAccessToken(config = process.env) {
  if (config.WECHAT_ACCESS_TOKEN) {
    return config.WECHAT_ACCESS_TOKEN;
  }

  const appId = config.WECHAT_APP_ID;
  const appSecret = config.WECHAT_APP_SECRET;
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

async function formUpload(url, filePathOrName, buffer, mimeType) {
  const formData = new FormData();
  formData.append('media', new Blob([buffer], { type: mimeType }), path.basename(filePathOrName));
  return fetchWechatJson(url, {
    method: 'POST',
    body: formData
  });
}

async function uploadArticleImage(accessToken, asset) {
  const url = `https://api.weixin.qq.com/cgi-bin/media/uploadimg?access_token=${encodeURIComponent(accessToken)}`;
  const payload = await formUpload(url, asset.filename, asset.buffer, asset.mimeType);
  if (!payload.url) {
    throw new Error(`上传正文图片失败，请核对图片格式`);
  }
  return payload.url;
}

async function uploadPermanentImage(accessToken, asset) {
  const url =
    `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${encodeURIComponent(accessToken)}` +
    '&type=image';
  const payload = await formUpload(url, asset.filename, asset.buffer, asset.mimeType);
  if (!payload.media_id) {
    throw new Error(`上传永久素材失败，请核对接口权限和图片格式`);
  }
  return payload.media_id;
}

async function loadAssetBytes(assetPath) {
  if (/^https?:\/\//i.test(assetPath)) {
    const response = await fetch(assetPath);
    if (!response.ok) {
      throw new Error(`下载远程图片失败 ${response.status}: ${assetPath}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    const url = new URL(assetPath);
    return {
      buffer: Buffer.from(arrayBuffer),
      mimeType: response.headers.get('content-type') || 'application/octet-stream',
      filename: path.basename(url.pathname) || 'image'
    };
  }

  const resolved = resolveInputPath(assetPath);
  const buffer = await fs.readFile(resolved);
  return {
    buffer,
    mimeType: guessMimeType(resolved),
    filename: path.basename(resolved)
  };
}

export function renderMarkdown(markdown) {
  return renderMarkdownCore(markdown);
}

export async function styleWechatHtml(rawHtml, title, options = {}) {
  return styleWechatHtmlCore(rawHtml, title, options);
}

function toImagePlanMap(imagePlan = []) {
  return new Map(imagePlan.map((item) => [item.id, item]));
}

export function stripImageSlotMarkers(markdown) {
  return stripImageSlotMarkersCore(markdown);
}

export function applyImageManifestToMarkdown(markdown, imagePlan = [], imageManifest = { images: [] }) {
  return applyImageManifestToMarkdownCore(markdown, imagePlan, imageManifest);
}

export async function replaceImagesWithWechatUrls(
  html,
  accessToken,
  { uploadFn = uploadArticleImage, loadAssetFn = loadAssetBytes } = {}
) {
  const $ = cheerio.load(html, { decodeEntities: false });
  const cache = new Map();

  const images = $('img').toArray();
  for (const image of images) {
    const src = image.attribs.src;
    if (!src) continue;

    const cacheKey = src;
    let url = cache.get(cacheKey);
    if (!url) {
      const asset = await loadAssetFn(src);
      url = await uploadFn(accessToken, asset);
      cache.set(cacheKey, url);
    }
    image.attribs.src = url;
  }

  return $.root().html() || html;
}

async function createDraft(accessToken, payload, updateMediaId) {
  if (updateMediaId) {
    const url = `https://api.weixin.qq.com/cgi-bin/draft/update?access_token=${encodeURIComponent(accessToken)}`;
    const response = await fetchWechatJson(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({
        media_id: updateMediaId,
        index: 0,
        articles: payload.articles[0]
      })
    });
    if (response.errcode !== 0) {
      throw new Error(`更新草稿失败: ${JSON.stringify(response)}`);
    }
    return updateMediaId;
  }

  const url = `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${encodeURIComponent(accessToken)}`;
  const response = await fetchWechatJson(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify(payload)
  });
  if (!response.media_id) {
    throw new Error(`创建草稿失败: ${JSON.stringify(response)}`);
  }
  return response.media_id;
}

async function writeHtmlIfNeeded(outputPath, html) {
  if (!outputPath) return;
  const resolved = resolveInputPath(outputPath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, html, 'utf8');
}

async function writeMarkdownIfNeeded(outputPath, markdown) {
  if (!outputPath) return;
  const resolved = resolveInputPath(outputPath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, markdown, 'utf8');
}

async function writeJsonIfNeeded(outputPath, payload) {
  if (!outputPath) return;
  const resolved = resolveInputPath(outputPath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, JSON.stringify(payload, null, 2), 'utf8');
}

async function readJsonFile(filePath) {
  const resolved = resolveInputPath(filePath);
  const raw = await fs.readFile(resolved, 'utf8');
  return JSON.parse(raw);
}

export function extractResponseText(payload) {
  if (typeof payload?.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text.trim();
  }

  const texts = [];
  for (const item of payload?.output || []) {
    if (item?.type !== 'message') continue;
    for (const contentItem of item.content || []) {
      if ((contentItem.type === 'output_text' || contentItem.type === 'text') && contentItem.text) {
        texts.push(contentItem.text);
      }
    }
  }
  return texts.join('\n').trim();
}

function extractChatCompletionText(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item?.text === 'string') return item.text;
        if (typeof item?.content === 'string') return item.content;
        return '';
      })
      .join('\n')
      .trim();
  }
  return '';
}

export function buildArticlePrompt({ title, brainDump }) {
  return [
    `标题：${title}`,
    '',
    '以下是用户的口述整理 / 素材笔记：',
    brainDump.trim(),
    '',
    '请基于这些内容生成一篇适合微信公众号发布的中文文章。',
    '',
    '通用公众号写作要求：',
    WRITING_STYLE_GUIDE,
    '',
    '要求：',
    '1. 输出自然、好读、像真人写的中文公众号文章。',
    '2. 标题、开头、正文和结尾都要贴合上面的通用公众号写作要求。',
    '3. 如果文章适合配图，可在 markdown 中插入最多 3 个图片槽位注释，格式严格为 <!-- IMAGE_SLOT:slot-id --> 。',
    '4. image_plan 中的 id 必须和 markdown 里的 IMAGE_SLOT 注释完全对应。',
    '5. 封面图单独在 cover_prompt 中提供，不要把封面图混进正文 image_plan。'
  ].join('\n');
}

function resolveWriterProvider(provider = process.env.WECHAT_WRITER_PROVIDER) {
  if (provider) return provider;
  if (process.env.DEEPSEEK_API_KEY) return 'deepseek';
  return 'openai';
}

function normalizeImagePlan(rawImagePlan = []) {
  return normalizeImagePlanCore(rawImagePlan);
}

function buildImagePlanPayload(article) {
  return buildImagePlanPayloadCore(article);
}

export async function generateArticleMarkdown({
  title,
  brainDump,
  provider = resolveWriterProvider(),
  apiKey,
  model,
  fetchImpl = fetch
}) {
  if (!brainDump?.trim()) {
    throw new Error('缺少口述整理内容，无法生成文章');
  }

  const resolvedProvider = resolveWriterProvider(provider);
  let responseText = '';

  if (resolvedProvider === 'openai') {
    const resolvedApiKey = apiKey || process.env.OPENAI_API_KEY;
    const resolvedModel = model || process.env.WECHAT_WRITER_MODEL || 'gpt-5';
    if (!resolvedApiKey) {
      throw new Error('缺少 OPENAI_API_KEY，无法从标题/口述自动生成文章');
    }

    const payload = await fetchModelJson(
      'https://api.openai.com/v1/responses',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${resolvedApiKey}`
        },
        body: JSON.stringify({
          model: resolvedModel,
          store: false,
          instructions:
            '你是一个中文公众号写作助手。请根据用户给出的标题和口述整理，生成一篇适合微信公众号的原创中文文章。要求：中文自然、逻辑清晰、不是提纲腔、不写提示词痕迹、不写多余解释。必须输出 JSON。',
          input: buildArticlePrompt({ title, brainDump }),
          text: {
            format: {
              type: 'json_schema',
              name: 'wechat_article',
              strict: true,
              schema: ARTICLE_SCHEMA
            }
          }
        })
      },
      fetchImpl
    );

    responseText = extractResponseText(payload);
  } else if (resolvedProvider === 'deepseek') {
    const resolvedApiKey = apiKey || process.env.DEEPSEEK_API_KEY;
    const resolvedModel = model || process.env.WECHAT_WRITER_MODEL || 'deepseek-chat';
    if (!resolvedApiKey) {
      throw new Error('缺少 DEEPSEEK_API_KEY，无法从标题/口述自动生成文章');
    }

    const payload = await fetchModelJson(
      'https://api.deepseek.com/chat/completions',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${resolvedApiKey}`
        },
        body: JSON.stringify({
          model: resolvedModel,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                '你是一个中文公众号写作助手。请根据用户给出的标题和口述整理，生成一篇适合微信公众号的原创中文文章。要求：中文自然、逻辑清晰、不是提纲腔、不写提示词痕迹、不写多余解释。必须输出合法 JSON。'
            },
            {
              role: 'user',
              content: buildArticlePrompt({ title, brainDump })
            }
          ]
        })
      },
      fetchImpl
    );

    responseText = extractChatCompletionText(payload);
  } else {
    throw new Error(`不支持的写作 provider: ${resolvedProvider}`);
  }

  if (!responseText) {
    throw new Error(`${resolvedProvider} 返回为空，无法生成文章`);
  }

  let structured;
  try {
    structured = JSON.parse(responseText);
  } catch (error) {
    throw new Error(`生成结果不是合法 JSON: ${error.message}`);
  }

  const markdown = (structured?.markdown || structured?.content || '').trim();
  if (!markdown) {
    throw new Error('生成结果里缺少 markdown');
  }

  return {
    title: structured.title?.trim() || title,
    summary: structured.summary?.trim() || clipText(stripMarkdown(markdown), 128),
    markdown,
    coverPrompt: structured.cover_prompt,
    imagePlan: normalizeImagePlan(structured.image_plan)
  };
}

export function buildDraftPayload({
  articleType = 'news',
  title,
  author,
  digest,
  content,
  contentSourceUrl,
  thumbMediaId,
  imageMediaIds = [],
  needOpenComment = process.env.WECHAT_NEED_OPEN_COMMENT || '1',
  onlyFansCanComment = process.env.WECHAT_ONLY_FANS_CAN_COMMENT || '0'
}) {
  if (articleType === 'newspic') {
    const article = {
      article_type: 'newspic',
      title,
      content,
      image_info: {
        image_list: imageMediaIds.map((imageMediaId) => ({ image_media_id: imageMediaId }))
      },
      need_open_comment: Number(needOpenComment || '1'),
      only_fans_can_comment: Number(onlyFansCanComment || '0')
    };
    if (author) article.author = author;
    if (digest) article.digest = digest;
    if (contentSourceUrl) article.content_source_url = contentSourceUrl;
    return { articles: [article] };
  }

  return {
    articles: [
      {
        article_type: 'news',
        title,
        author,
        digest,
        content,
        content_source_url: contentSourceUrl,
        thumb_media_id: thumbMediaId,
        need_open_comment: Number(needOpenComment || '1'),
        only_fans_can_comment: Number(onlyFansCanComment || '0')
      }
    ]
  };
}

function resolveCoverImage(args, imageManifest) {
  return args['cover-image'] || imageManifest?.cover_image || null;
}

function ensureManifestShape(imageManifest) {
  return {
    cover_image: imageManifest?.cover_image || null,
    images: Array.isArray(imageManifest?.images) ? imageManifest.images : []
  };
}

const NEWSPIC_MAX_IMAGES = 20;
const NEWSPIC_CONTENT_MAX_BYTES = 2000;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp']);

export function resolveArticleType(args = {}, env = process.env) {
  const raw = String(args['article-type'] || env.WECHAT_ARTICLE_TYPE || 'news')
    .trim()
    .toLowerCase();
  if (raw !== 'news' && raw !== 'newspic') {
    throw new Error(`不支持的 --article-type: ${raw}；只支持 news（图文消息）和 newspic（图片消息/贴图）`);
  }
  return raw;
}

// 贴图文案是纯文本，必须保留换行；不能复用会把换行压成空格的 stripMarkdown。
export function markdownToPlainText(markdown) {
  return String(markdown || '')
    .replace(/\r\n?/g, '\n')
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
    .replace(/<[^>]+>/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function collectDraftImages(args = {}) {
  const paths = String(args.images || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => resolveInputPath(item));

  if (args['image-dir']) {
    const dir = resolveInputPath(args['image-dir']);
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      throw new Error(`读取图片目录失败 ${dir}: ${error.message}`);
    }
    const fromDir = entries
      .filter(
        (entry) => entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
      )
      .map((entry) => path.join(dir, entry.name))
      .sort((left, right) => left.localeCompare(right, 'zh-Hans-CN', { numeric: true }));
    paths.push(...fromDir);
  }

  return [...new Set(paths)];
}

async function runNewspicDraft({ title, args, source, articleType }) {
  const imagePaths = await collectDraftImages(args);
  if (imagePaths.length === 0) {
    throw new Error(
      '贴图草稿至少需要一张图片：请用 --images a.png,b.png 或 --image-dir /abs/dir 指定'
    );
  }
  if (imagePaths.length > NEWSPIC_MAX_IMAGES) {
    throw new Error(`贴图最多 ${NEWSPIC_MAX_IMAGES} 张图片，当前提供了 ${imagePaths.length} 张`);
  }

  const content = markdownToPlainText(source.markdown);
  if (!content) {
    throw new Error('贴图正文为空，请提供 --markdown-file / --html-file / --brain-dump');
  }

  const contentBytes = Buffer.byteLength(content, 'utf8');
  if (contentBytes > NEWSPIC_CONTENT_MAX_BYTES) {
    console.warn(
      `警告: 贴图正文 ${contentBytes} 字节，可能超出接口限制（建议 ≤ ${NEWSPIC_CONTENT_MAX_BYTES} 字节）`
    );
  }

  const dryRun = Boolean(args['dry-run']);
  const digest = clipText(args.digest || source.summary || clipText(content, 54), 128);
  const contentSourceUrl = args['content-source-url'] || '';
  const accountSlugs = resolveAccountSlugs(args);
  const accountsDir = resolveAccountsDir(args);

  const results = await publishToAccounts(accountSlugs, async (accountSlug) => {
    const profile = await loadAccountProfile(accountSlug, { accountsDir });
    if (!args['dry-run'] && profile.missing.length > 0) {
      throw new Error(`账号配置不完整，缺少 ${profile.missing.join(', ')}`);
    }

    const author = clipText(args.author || profile.config.WECHAT_DEFAULT_AUTHOR || '', 16);
    const commentOptions = {
      needOpenComment: profile.config.WECHAT_NEED_OPEN_COMMENT,
      onlyFansCanComment: profile.config.WECHAT_ONLY_FANS_CAN_COMMENT
    };

    if (dryRun) {
      const payload = buildDraftPayload({
        articleType,
        title,
        author,
        digest,
        content,
        contentSourceUrl,
        imageMediaIds: imagePaths.map((_, index) => `<IMAGE_MEDIA_ID_${index + 1}>`),
        ...commentOptions
      });
      return { name: profile.name, dry_run: true, image_count: imagePaths.length, payload };
    }

    const accessToken = await getAccessToken(profile.config);
    const imageMediaIds = [];
    for (const imagePath of imagePaths) {
      const asset = await loadAssetBytes(imagePath);
      imageMediaIds.push(await uploadPermanentImage(accessToken, asset));
    }

    const payload = buildDraftPayload({
      articleType,
      title,
      author,
      digest,
      content,
      contentSourceUrl,
      imageMediaIds,
      ...commentOptions
    });

    const mediaId = await createDraft(accessToken, payload, args['update-media-id']);
    return { name: profile.name, media_id: mediaId, image_count: imageMediaIds.length, author };
  });

  const ok = results.every((result) => result.ok);
  const output = {
    ok,
    mode: 'newspic-draft',
    article_type: articleType,
    title,
    dry_run: dryRun,
    content_bytes: contentBytes,
    content_preview: clipText(content.replace(/\n/g, ' / '), 60),
    image_count: imagePaths.length,
    images: imagePaths,
    markdown_file: source.markdownFile,
    accounts: results
  };
  console.log(JSON.stringify(output, null, 2));
  return output;
}

async function resolveMarkdownSource(args) {
  if (args['markdown-file']) {
    const markdownFile = resolveInputPath(args['markdown-file']);
    let imagePlan = [];
    let coverPrompt = null;

    if (args['image-plan-file']) {
      const planPayload = await readJsonFile(args['image-plan-file']);
      imagePlan = normalizeImagePlan(planPayload.image_plan || planPayload.imagePlan || []);
      coverPrompt = planPayload.cover_prompt || planPayload.coverPrompt || null;
    }

    return {
      markdown: await fs.readFile(markdownFile, 'utf8'),
      markdownFile,
      generated: false,
      summary: '',
      imagePlan,
      coverPrompt
    };
  }

  if (args['html-file'] || args['richtext-file']) {
    const htmlFile = resolveInputPath(args['html-file'] || args['richtext-file']);
    const markdown = convertHtmlToMarkdown(await fs.readFile(htmlFile, 'utf8'));
    await writeMarkdownIfNeeded(args['output-markdown'], markdown);

    return {
      markdown,
      markdownFile: args['output-markdown'] ? resolveInputPath(args['output-markdown']) : null,
      generated: false,
      summary: '',
      imagePlan: [],
      coverPrompt: null
    };
  }

  let brainDump = args['brain-dump'] || '';
  if (args['brain-dump-file']) {
    const brainDumpFile = resolveInputPath(args['brain-dump-file']);
    brainDump = await fs.readFile(brainDumpFile, 'utf8');
  }

  if (!brainDump.trim()) {
    throw new Error('缺少 --markdown-file，且没有提供 --brain-dump 或 --brain-dump-file');
  }

  const generated = await generateArticleMarkdown({
    title: args.title,
    brainDump
  });

  await writeMarkdownIfNeeded(args['output-markdown'], generated.markdown);
  await writeJsonIfNeeded(args['output-image-plan'], buildImagePlanPayload(generated));

  return {
    markdown: generated.markdown,
    markdownFile: args['output-markdown'] ? resolveInputPath(args['output-markdown']) : null,
    generated: true,
    summary: generated.summary,
    imagePlan: generated.imagePlan,
    coverPrompt: generated.coverPrompt
  };
}

function buildGenerateOnlyOutput({ title, source, args }) {
  return {
    mode: 'generate-only',
    title,
    markdown_file: source.markdownFile,
    image_plan_file: args['output-image-plan'] ? resolveInputPath(args['output-image-plan']) : null,
    generated: source.generated,
    image_slot_count: source.imagePlan.length,
    cover_prompt: source.coverPrompt
  };
}

export async function runCli(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);

  if (args.help) {
    printHelp();
    return { mode: 'help' };
  }

  if (args['list-themes']) {
    const themes = await listThemes();
    const output = { themes };
    console.log(JSON.stringify(output, null, 2));
    return output;
  }

  if (args['list-accounts']) {
    const accountsDir = resolveAccountsDir(args);
    const output = {
      accounts_dir: accountsDir,
      accounts: await listAccountProfiles({ accountsDir })
    };
    console.log(JSON.stringify(output, null, 2));
    return output;
  }

  const modes = ['render-only', 'generate-only', 'dry-run', 'save-draft'].filter(k => args[k]);
  if (modes.length !== 1) {
    throw new Error('选择一种模式 --render-only、--dry-run、--generate-only 或 --save-draft');
  }
  if ((args['brain-dump'] || args['brain-dump-file']) && !args['generate-only']) {
    throw new Error('口述材料需用 --generate-only 单独生成，再审核 Markdown。');
  }
  if (args['update-media-id'] && (!args['save-draft'] || args.accounts)) {
    throw new Error('更新已有草稿需要 --save-draft 且一次只操作一个账号。');
  }
  const title = clipText(args.title || '', 32);
  if (!title) {
    throw new Error('缺少 --title');
  }

  const themeName = args.theme || process.env.WECHAT_THEME || 'default';
  const generateOnly = Boolean(args['generate-only']);
  const renderOnly = Boolean(args['render-only']);

  const articleType = resolveArticleType(args);
  if (articleType === 'newspic') {
    if (generateOnly || renderOnly) {
      throw new Error('贴图（newspic）走纯文本路径，不支持 --generate-only / --render-only');
    }
    const newspicSource = await resolveMarkdownSource({ ...args, title });
    return runNewspicDraft({ title, args, source: newspicSource, articleType });
  }

  const source = await resolveMarkdownSource({ ...args, title });
  const imageManifest = args['image-manifest-file']
    ? ensureManifestShape(await readJsonFile(args['image-manifest-file']))
    : ensureManifestShape();

  const markdownWithImages = applyImageManifestToMarkdown(
    source.markdown,
    source.imagePlan,
    imageManifest
  );
  const cleanedMarkdown = stripImageSlotMarkers(markdownWithImages);

  if (generateOnly) {
    const output = buildGenerateOnlyOutput({ title, source, args });
    console.log(JSON.stringify(output, null, 2));
    return output;
  }

  const rawHtml = renderMarkdown(cleanedMarkdown);
  let styledHtml = await styleWechatHtml(rawHtml, title, { themeName });
  await writeHtmlIfNeeded(args['output-html'], styledHtml);

  if (renderOnly) {
    const output = {
      mode: 'render-only',
      title,
      theme: themeName,
      markdown_file: source.markdownFile,
      generated: source.generated,
      image_slot_count: source.imagePlan.length,
      image_manifest_file: args['image-manifest-file']
        ? resolveInputPath(args['image-manifest-file'])
        : null,
      output_html: args['output-html'] ? resolveInputPath(args['output-html']) : null
    };
    console.log(JSON.stringify(output, null, 2));
    return output;
  }

  const coverImage = resolveCoverImage(args, imageManifest);
  if (!coverImage && !args['dry-run']) {
    throw new Error('发布到公众号草稿箱时必须提供 --cover-image，或在 image-manifest.json 里提供 cover_image');
  }

  const digest = clipText(
    args.digest || source.summary || clipText(stripMarkdown(cleanedMarkdown), 54),
    128
  );
  const contentSourceUrl = args['content-source-url'] || '';
  const accountSlugs = resolveAccountSlugs(args);
  const accountsDir = resolveAccountsDir(args);
  const results = await publishToAccounts(accountSlugs, async (accountSlug) => {
    const profile = await loadAccountProfile(accountSlug, { accountsDir });
    if (!args['dry-run'] && profile.missing.length > 0) {
      throw new Error(`账号配置不完整，缺少 ${profile.missing.join(', ')}`);
    }

    const author = clipText(args.author || profile.config.WECHAT_DEFAULT_AUTHOR || '', 16);
    if (args['dry-run']) {
      return {
        name: profile.name,
        dry_run: true,
        payload: buildDraftPayload({
          title, author, digest, content: styledHtml, contentSourceUrl,
          thumbMediaId: '<THUMB_MEDIA_ID>',
          needOpenComment: profile.config.WECHAT_NEED_OPEN_COMMENT,
          onlyFansCanComment: profile.config.WECHAT_ONLY_FANS_CAN_COMMENT
        })
      };
    }
    const accessToken = await getAccessToken(profile.config);
    const accountHtml = await replaceImagesWithWechatUrls(styledHtml, accessToken);
    if (accountSlugs.length === 1) {
      await writeHtmlIfNeeded(args['output-html'], accountHtml);
    }

    const coverAsset = await loadAssetBytes(coverImage);
    const thumbMediaId = await uploadPermanentImage(accessToken, coverAsset);
    const payload = buildDraftPayload({
      title,
      author,
      digest,
      content: accountHtml,
      contentSourceUrl,
      thumbMediaId,
      needOpenComment: profile.config.WECHAT_NEED_OPEN_COMMENT,
      onlyFansCanComment: profile.config.WECHAT_ONLY_FANS_CAN_COMMENT
    });

    const contentLength = payload.articles[0].content.length;
    const contentBytes = Buffer.byteLength(payload.articles[0].content, 'utf8');
    if (contentLength > 20000 || contentBytes > 1024 * 1024) {
      console.warn(
        `警告: 账号 ${profile.name} 的 HTML 长度为 ${contentLength} 字符，${contentBytes} 字节，可能超出公众号接口推荐大小`
      );
    }

    const mediaId = await createDraft(accessToken, payload, args['update-media-id']);
    return { name: profile.name, media_id: mediaId, author };
  });
  const ok = results.every((result) => result.ok);
  const output = {
    ok,
    accounts: results,
    title,
    theme: themeName,
    digest,
    markdown_file: source.markdownFile,
    generated: source.generated,
    image_slot_count: source.imagePlan.length,
    cover_prompt: source.coverPrompt,
    output_html: args['output-html'] ? resolveInputPath(args['output-html']) : null
  };
  console.log(JSON.stringify(output, null, 2));
  return output;
}

const isCliEntry =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCliEntry) {
  loadEnvFile();
  runCli()
    .then((result) => {
      if (result?.ok === false) process.exitCode = 1;
    })
    .catch((error) => {
      console.error(`[wechat_draft_pipeline] ${error.message}`);
      process.exitCode = 1;
    });
}
