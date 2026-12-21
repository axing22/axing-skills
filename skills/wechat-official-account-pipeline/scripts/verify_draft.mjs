#!/usr/bin/env node
import path from 'node:path';
import { load } from 'cheerio';
import { pathToFileURL } from 'node:url';
import {
  loadEnvFile, loadAccountProfile, getAccessToken, parseArgs
} from './wechat_draft_pipeline.mjs';

export async function readDraft(accessToken, mediaId, fetchImpl = fetch) {
  if (!mediaId) throw new Error('缺少 --media-id');
  const url = new URL('https://api.weixin.qq.com/cgi-bin/draft/get');
  url.searchParams.set('access_token', accessToken);
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ media_id: mediaId })
  });
  const result = await response.json();
  if (!response.ok || result.errcode) {
    throw new Error(`草稿回读失败：HTTP ${response.status}，微信错误码 ${result.errcode ?? 'unknown'}`);
  }
  if (!Array.isArray(result.news_item) || !result.news_item.length) {
    throw new Error('草稿回读没有返回文章，无法核验');
  }
  return result.news_item.map((article) => ({
    title: article.title,
    author: article.author ?? null,
    digest: article.digest ?? null,
    content_source_url: article.content_source_url ?? null,
    article_type: article.article_type ?? null,
    content: article.content,
    thumb_media_id: article.thumb_media_id ?? null,
    image_count: article.image_info?.image_list?.length ??
      (article.article_type === 'news' && typeof article.content === 'string'
        ? load(article.content)('img').length : null),
    need_open_comment: article.need_open_comment ?? null,
    only_fans_can_comment: article.only_fans_can_comment ?? null
  }));
}

async function main() {
  loadEnvFile();
  const args = parseArgs(process.argv.slice(2));
  if (!args['media-id']) throw new Error('缺少 --media-id');
  const accountsDir = args['accounts-dir'] || process.env.WECHAT_ACCOUNTS_DIR;
  const profile = await loadAccountProfile(args.account || 'default', accountsDir ? { accountsDir } : {});
  if (profile.missing.length) throw new Error(`账号配置缺少 ${profile.missing.join(', ')}`);
  const token = await getAccessToken(profile.config);
  const articles = await readDraft(token, args['media-id']);
  console.log(JSON.stringify({ account: profile.name, media_id: args['media-id'], articles }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(() => {
    console.error('草稿回读失败；请在本机核查参数、账号配置、网络与接口权限，不要重复创建草稿。');
    process.exitCode = 1;
  });
}
