import test from 'node:test';
import assert from 'node:assert/strict';

import {
  articleToMarkdownDocument,
  normalizeArticleRecord,
  parseArgs,
  sanitizeFileName
} from '../scripts/wechat_article_sync.mjs';

test('parseArgs sets article sync defaults and common flags', () => {
  const args = parseArgs(['--limit', '5', '--offset', '2', '--page-size', '50', '--dry-run']);

  assert.equal(args.source, 'published');
  assert.equal(args.limit, 5);
  assert.equal(args.offset, 2);
  assert.equal(args.pageSize, 20);
  assert.equal(args.dryRun, true);
  assert.match(args.outputDir, /archive$/);
  assert.match(args.indexFile, /公众号文章索引\.md$/);
});

test('sanitizeFileName removes characters unsafe for file paths', () => {
  assert.equal(sanitizeFileName('AI/工具: 从 0 到 1?'), 'AI 工具 从 0 到 1');
});

test('normalizeArticleRecord preserves article metadata from batch item', () => {
  const record = normalizeArticleRecord(
    {
      article_id: 'ARTICLE_ID',
      update_time: 1710000000
    },
    {
      title: '标题',
      author: '作者',
      digest: '摘要',
      content: '<p>正文</p>',
      url: 'https://mp.weixin.qq.com/s/example'
    },
    1
  );

  assert.equal(record.articleId, 'ARTICLE_ID');
  assert.equal(record.position, 1);
  assert.equal(record.title, '标题');
  assert.equal(record.updateTime, 1710000000);
});

test('normalizeArticleRecord decodes escaped unicode text from WeChat payloads', () => {
  const record = normalizeArticleRecord(
    {
      media_id: 'MEDIA_ID',
      update_time: 1710000000
    },
    {
      title: 'OpenClaw\\uff1a\\u7ec8\\u7aef AI \\u52a9\\u624b',
      digest: '\\u4e00\\u6bb5\\u6458\\u8981',
      content: '<p>\\u8fd9\\u662f\\u6b63\\u6587</p>'
    },
    0,
    'draft'
  );

  assert.equal(record.title, 'OpenClaw：终端 AI 助手');
  assert.equal(record.digest, '一段摘要');
  assert.equal(record.content, '<p>这是正文</p>');
});

test('articleToMarkdownDocument converts WeChat html to Obsidian markdown', () => {
  const markdown = articleToMarkdownDocument({
    articleId: 'ARTICLE_ID',
    position: 0,
    title: '标题',
    author: '作者',
    digest: '摘要',
    content: '<p>第一段 <strong>重点</strong></p><img data-src="https://example.com/a.png" alt="图">',
    contentSourceUrl: '',
    url: 'https://mp.weixin.qq.com/s/example',
    createTime: 1710000000,
    updateTime: 1710000000,
    publishTime: 1710000000
  });

  assert.match(markdown, /^---/);
  assert.match(markdown, /account: .+/);
  assert.match(markdown, /# 标题/);
  assert.match(markdown, /第一段 \*\*重点\*\*/);
  assert.match(markdown, /!\[图\]\(https:\/\/example\.com\/a\.png\)/);
});
