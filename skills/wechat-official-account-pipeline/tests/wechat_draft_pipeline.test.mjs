import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  applyImageManifestToMarkdown,
  buildArticlePrompt,
  buildDraftPayload,
  convertHtmlToMarkdown,
  extractResponseText,
  generateArticleMarkdown,
  listAccountProfiles,
  listThemes,
  loadAccountProfile,
  parseEnvContent,
  publishToAccounts,
  replaceImagesWithWechatUrls,
  resolveAccountSlugs,
  stripMarkdown,
  styleWechatHtml
} from '../scripts/wechat_draft_pipeline.mjs';

test('parseEnvContent reads quoted values', () => {
  assert.deepEqual(parseEnvContent('WECHAT_APP_ID="app-id"\nWECHAT_APP_SECRET=secret\n'), {
    WECHAT_APP_ID: 'app-id',
    WECHAT_APP_SECRET: 'secret'
  });
});

test('resolveAccountSlugs supports one, many, deduplication, and the default profile', () => {
  assert.deepEqual(resolveAccountSlugs({}), ['default']);
  assert.deepEqual(resolveAccountSlugs({ account: 'ai-one' }), ['ai-one']);
  assert.deepEqual(resolveAccountSlugs({ accounts: 'default,ai-one,ai-one' }), [
    'default',
    'ai-one'
  ]);
  assert.throws(
    () => resolveAccountSlugs({ account: 'ai-one', accounts: 'ai-two' }),
    /不能同时使用/
  );
  assert.throws(() => resolveAccountSlugs({ account: '../secret' }), /账号标识不合法/);
});

test('account profiles require their own credentials and account listing hides values', async () => {
  const accountsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wechat-accounts-'));
  try {
    await fs.writeFile(
      path.join(accountsDir, 'ai-one.env'),
      'WECHAT_ACCOUNT_NAME="AI 一号"\nWECHAT_APP_ID=ai-id\nWECHAT_APP_SECRET=ai-secret\n'
    );
    await fs.writeFile(path.join(accountsDir, 'ai-two.env'), 'WECHAT_ACCOUNT_NAME="AI 二号"\n');

    const profile = await loadAccountProfile('ai-two', {
      accountsDir,
      env: { WECHAT_APP_ID: 'default-id', WECHAT_APP_SECRET: 'default-secret' }
    });
    assert.deepEqual(profile.missing, ['WECHAT_APP_ID', 'WECHAT_APP_SECRET']);

    const listed = await listAccountProfiles({
      accountsDir,
      env: {
        WECHAT_ACCOUNT_NAME: '原公众号',
        WECHAT_APP_ID: 'default-id',
        WECHAT_APP_SECRET: 'default-secret'
      }
    });
    assert.deepEqual(listed, [
      { account: 'default', name: '原公众号', ready: true, missing: [] },
      { account: 'ai-one', name: 'AI 一号', ready: true, missing: [] },
      {
        account: 'ai-two',
        name: 'AI 二号',
        ready: false,
        missing: ['WECHAT_APP_ID', 'WECHAT_APP_SECRET']
      }
    ]);
    assert.doesNotMatch(JSON.stringify(listed), /ai-secret|default-secret|ai-id|default-id/);
  } finally {
    await fs.rm(accountsDir, { recursive: true, force: true });
  }
});

test('publishToAccounts isolates account failures and continues publishing', async () => {
  const results = await publishToAccounts(['one', 'two', 'three'], async (account) => {
    if (account === 'two') throw new Error('permission denied');
    return { media_id: `media-${account}` };
  });

  assert.deepEqual(results, [
    { account: 'one', ok: true, media_id: 'media-one' },
    { account: 'two', ok: false, error: 'permission denied' },
    { account: 'three', ok: true, media_id: 'media-three' }
  ]);
});

test('stripMarkdown removes common markdown syntax', () => {
  const source = '# 标题\n\n这是一段 **加粗** 文本，还有 [链接](https://example.com)。';
  assert.equal(stripMarkdown(source), '标题 这是一段 加粗 文本，还有 链接。');
});

test('styleWechatHtml injects inline styles for WeChat article html', async () => {
  const html = await styleWechatHtml('<h1>标题</h1><p>正文</p>', '标题');
  assert.match(html, /data-role="article"/);
  assert.match(html, /font-family:-apple-system/);
  assert.match(html, /<p style="[^"]*margin:0 0 18px;[^"]*">正文<\/p>/);
});

test('styleWechatHtml applies WeChat compatibility fixes for lists and punctuation', async () => {
  const html = await styleWechatHtml(
    '<ul><li><p><strong>注意</strong>：先看这里</p></li></ul>',
    '标题'
  );

  assert.match(html, /<section/);
  assert.doesNotMatch(html, /<li[^>]*>\s*<p/i);
  assert.match(html, /<strong[^>]*>注意：<\/strong>先看这里/);
  assert.match(html, /<li[^>]*style="[^"]*font-family:/);
});

test('focus-green keeps body copy neutral while preserving green headings', async () => {
  const html = await styleWechatHtml('<h2>小节</h2><p>正文</p><ul><li>要点</li></ul>', '标题', {
    themeName: 'focus-green'
  });

  assert.match(html, /<section[^>]*style="[^"]*color:#333333;/);
  assert.match(html, /<p style="[^"]*color:#333333;[^"]*">正文<\/p>/);
  assert.match(html, /<li[^>]*style="[^"]*color:#333333;[^"]*">要点<\/li>/);
  assert.match(html, /<h2 style="[^"]*color:#17351f;[^"]*">小节<\/h2>/);
});

test('styleWechatHtml converts consecutive image paragraphs into a WeChat-safe table grid', async () => {
  const html = await styleWechatHtml(
    '<p><img src="a.png" alt="A"></p><p><img src="b.png" alt="B"></p>',
    '标题'
  );

  assert.match(html, /data-role="image-grid"/);
  assert.match(html, /<table/);
  assert.match(html, /<td/);
  assert.match(html, /a\.png/);
  assert.match(html, /b\.png/);
});

test('extractResponseText skips reasoning items and joins assistant text', () => {
  const payload = {
    output: [
      { type: 'reasoning', id: 'rs_123' },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: '{"title":"A","summary":"B","markdown":"# C"}' }]
      }
    ]
  };
  assert.equal(extractResponseText(payload), '{"title":"A","summary":"B","markdown":"# C"}');
});

test('buildDraftPayload keeps expected article fields', () => {
  const payload = buildDraftPayload({
    title: '标题',
    author: '作者',
    digest: '摘要',
    content: '<section>正文</section>',
    contentSourceUrl: 'https://example.com',
    thumbMediaId: 'MEDIA_ID'
  });

  assert.equal(payload.articles.length, 1);
  assert.equal(payload.articles[0].title, '标题');
  assert.equal(payload.articles[0].thumb_media_id, 'MEDIA_ID');
});

test('listThemes exposes built-in theme names', async () => {
  const themes = await listThemes();
  for (const theme of [
    'default',
    'focus-green',
    'wechat-native',
    'product-review',
    'deep-reading',
    'tech-note',
    'claude',
    'stripe',
    'sspai'
  ]) {
    assert.ok(themes.includes(theme), `${theme} should be available`);
  }
});

test('replaceImagesWithWechatUrls swaps image src and caches duplicate uploads', async () => {
  const html = '<section><img src="mock://same-image"><img src="mock://same-image"></section>';
  let uploadCalls = 0;
  const result = await replaceImagesWithWechatUrls(html, 'ACCESS_TOKEN', {
    loadAssetFn: async () => ({
      buffer: Buffer.from('fake'),
      mimeType: 'image/png',
      filename: 'fake.png'
    }),
    uploadFn: async () => {
      uploadCalls += 1;
      return 'https://mmbiz.qpic.cn/mock.png';
    }
  });

  assert.match(result, /https:\/\/mmbiz\.qpic\.cn\/mock\.png/);
  assert.equal(uploadCalls, 1);
});

test('buildArticlePrompt includes title and brain dump', () => {
  const prompt = buildArticlePrompt({
    title: '标题',
    brainDump: '这里是口述'
  });
  assert.match(prompt, /标题：标题/);
  assert.match(prompt, /这里是口述/);
});

test('buildArticlePrompt requires factual and reusable writing', () => {
  const prompt = buildArticlePrompt({
    title: '两句话用 skill 帮我做数据分析的 skill',
    brainDump: '这里是一次真实工具实测'
  });

  assert.match(prompt, /不得虚构/);
  assert.match(prompt, /亲测/);
  assert.match(prompt, /具体数字/);
  assert.match(prompt, /可复制/);
  assert.match(prompt, /避免空话/);
});

test('convertHtmlToMarkdown turns rich text html into clean markdown', () => {
  const markdown = convertHtmlToMarkdown(
    '<h1>标题</h1><p>这是一段 <strong>重点</strong> 内容。</p><ul><li>第一点</li><li>第二点</li></ul><img src="https://example.com/a.png" alt="图示">'
  );

  assert.match(markdown, /^# 标题/m);
  assert.match(markdown, /这是一段 \*\*重点\*\* 内容。/);
  assert.match(markdown, /- 第一点/);
  assert.match(markdown, /!\[图示\]\(https:\/\/example\.com\/a\.png\)/);
});

test('applyImageManifestToMarkdown replaces image slots with manifest images', () => {
  const markdown = '# 标题\n\n开头段落\n\n<!-- IMAGE_SLOT:lead-visual -->\n\n结尾';
  const result = applyImageManifestToMarkdown(
    markdown,
    [
      {
        id: 'lead-visual',
        alt: '流程示意图',
        prompt: '一张内容流程图',
        aspect_ratio: '16:9',
        placement: 'lead'
      }
    ],
    {
      images: [
        {
          id: 'lead-visual',
          path: '/tmp/lead-visual.png'
        }
      ]
    }
  );

  assert.match(result, /!\[流程示意图\]\(\/tmp\/lead-visual\.png\)/);
  assert.doesNotMatch(result, /IMAGE_SLOT/);
});

test('generateArticleMarkdown parses structured Responses API output', async () => {
  const article = await generateArticleMarkdown({
    title: '标题',
    brainDump: '这是一段口述',
    provider: 'openai',
    apiKey: 'test-key',
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return {
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({
                    title: '标题',
                    summary: '一段摘要',
                    markdown: '# 标题\n\n正文\n\n<!-- IMAGE_SLOT:lead-visual -->',
                    cover_prompt: {
                      prompt: '封面图提示词',
                      aspect_ratio: '2.35:1',
                      text_overlay: '标题题眼'
                    },
                    image_plan: [
                      {
                        id: 'lead-visual',
                        alt: '主视觉配图',
                        prompt: '正文配图提示词',
                        aspect_ratio: '16:9',
                        placement: 'lead'
                      }
                    ]
                  })
                }
              ]
            }
          ]
        };
      }
    })
  });

  assert.equal(article.summary, '一段摘要');
  assert.equal(article.markdown, '# 标题\n\n正文\n\n<!-- IMAGE_SLOT:lead-visual -->');
  assert.deepEqual(article.coverPrompt, {
    prompt: '封面图提示词',
    aspect_ratio: '2.35:1',
    text_overlay: '标题题眼'
  });
  assert.deepEqual(article.imagePlan, [
    {
      id: 'lead-visual',
      alt: '主视觉配图',
      prompt: '正文配图提示词',
      aspect_ratio: '16:9',
      placement: 'lead'
    }
  ]);
});

test('generateArticleMarkdown supports DeepSeek chat completions output', async () => {
  const article = await generateArticleMarkdown({
    title: '标题',
    brainDump: '这是一段口述',
    provider: 'deepseek',
    apiKey: 'test-deepseek-key',
    model: 'deepseek-chat',
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: '标题',
                  summary: 'DeepSeek 摘要',
                  markdown: '# 标题\n\nDeepSeek 正文',
                  cover_prompt: {
                    prompt: 'DeepSeek 封面图提示词',
                    aspect_ratio: '2.35:1',
                    text_overlay: '标题题眼'
                  },
                  image_plan: []
                })
              }
            }
          ]
        };
      }
    })
  });

  assert.equal(article.summary, 'DeepSeek 摘要');
  assert.equal(article.markdown, '# 标题\n\nDeepSeek 正文');
  assert.deepEqual(article.coverPrompt, {
    prompt: 'DeepSeek 封面图提示词',
    aspect_ratio: '2.35:1',
    text_overlay: '标题题眼'
  });
  assert.deepEqual(article.imagePlan, []);
});

test('generateArticleMarkdown accepts DeepSeek content field fallback', async () => {
  const article = await generateArticleMarkdown({
    title: '标题',
    brainDump: '这是一段口述',
    provider: 'deepseek',
    apiKey: 'test-deepseek-key',
    model: 'deepseek-chat',
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: '标题',
                  content: '# 标题\n\nDeepSeek content 字段正文',
                  image_plan: [{ id: 'lead-visual', prompt: '提示词' }]
                })
              }
            }
          ]
        };
      }
    })
  });

  assert.equal(article.markdown, '# 标题\n\nDeepSeek content 字段正文');
  assert.equal(article.summary, '标题 DeepSeek content 字段正文');
  assert.deepEqual(article.imagePlan, [
    {
      id: 'lead-visual',
      alt: undefined,
      prompt: '提示词',
      aspect_ratio: undefined,
      placement: undefined
    }
  ]);
});
