import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runCli, buildDraftPayload, markdownToPlainText } from '../scripts/wechat_draft_pipeline.mjs';
import { readDraft } from '../scripts/verify_draft.mjs';

test('news and newspic dry-run never upload or create drafts', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'draft-share-'));
  const originalFetch = globalThis.fetch;
  const originalLog = console.log;
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw new Error('Network forbidden in dry-run'); };
  console.log = () => {};
  try {
    await fs.writeFile(path.join(dir, 'sample.env'), 'WECHAT_APP_ID=test-id\nWECHAT_APP_SECRET=test-secret\nWECHAT_NEED_OPEN_COMMENT=1\nWECHAT_ONLY_FANS_CAN_COMMENT=0\n');
    await fs.writeFile(path.join(dir, 'article.md'), '第一段\n\n第二段');
    for (const articleType of ['news', 'newspic']) {
      const result = await runCli(['--title', '测试', '--article-type', articleType, '--account', 'sample', '--accounts-dir', dir, '--markdown-file', path.join(dir, 'article.md'), articleType === 'news' ? '--cover-image' : '--images', path.join(dir, 'image.png'), '--dry-run']);
      assert.equal(result.ok, true);
      const account = result.accounts[0];
      assert.equal(account.dry_run, true);
      const article = account.payload.articles[0];
      assert.equal(article.article_type, articleType);
      assert.equal(article.need_open_comment, 1);
      assert.equal(article.only_fans_can_comment, 0);
      if (articleType === 'newspic') {
        assert.equal(article.content, '第一段\n\n第二段');
        assert.equal(article.image_info.image_list.length, 1);
      }
    }
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = originalFetch;
    console.log = originalLog;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('both article types preserve explicitly disabled comments and follower-only setting', () => {
  for (const articleType of ['news', 'newspic']) {
    const { articles: [article] } = buildDraftPayload({ articleType, title: '标题', content: '正文', needOpenComment: '0', onlyFansCanComment: '1' });
    assert.equal(article.need_open_comment, 0);
    assert.equal(article.only_fans_can_comment, 1);
  }
  assert.equal(markdownToPlainText('第一段\n\n第二段'), '第一段\n\n第二段');
});

test('readback preserves missing fields as unknown and rejects API errors', async () => {
  const articles = await readDraft('fake-token', 'fake-media', async (url, init) => {
    assert.equal(url.pathname, '/cgi-bin/draft/get');
    assert.deepEqual(JSON.parse(init.body), { media_id: 'fake-media' });
    return { ok: true, json: async () => ({ news_item: [{ title: '测试', article_type: 'newspic', need_open_comment: 1, only_fans_can_comment: 0, image_info: { image_list: [{}] } }] }) };
  });
  assert.equal(articles[0].image_count, 1);
  assert.equal(articles[0].only_fans_can_comment, 0);
  assert.equal(articles[0].thumb_media_id, null);
  await assert.rejects(readDraft('fake-token', 'fake-media', async () => ({ ok: true, status: 200, json: async () => ({ errcode: 48001 }) })), /48001/);
  await assert.rejects(readDraft('fake-token', 'fake-media', async () => ({ ok: true, json: async () => ({}) })), /无法核验/);
});

test('news readback reports digest, article URL and inline image count', async () => {
  const news = {article_type: 'news', author: '作者', digest: '摘要', content_source_url: 'https://example.com/', content: '<img src="one"><p>正文</p><img data-src="two">'};
  const [item] = await readDraft('mock', 'mock', async () => Response.json({news_item:[news]}));
  assert.equal(item.image_count, 2);
  assert.equal(item.digest, news.digest);
  assert.equal(item.content_source_url, news.content_source_url);
  assert.equal(item.author, news.author);
});
