import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listThemes, runCli } from '../scripts/wechat_draft_pipeline.mjs';
import { parseArgs } from '../scripts/wechat_article_sync.mjs';
import { randomUUID } from 'node:crypto';

const sample = ['--title', '活动通知', '--markdown-file', 'examples/article.md'];

test('local modes never upload or require model or WeChat access', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected network'); });
  t.mock.method(console, 'log', () => {});
  await assert.rejects(runCli(sample), /选择一种模式/);
  await assert.rejects(runCli([...sample, '--dry-run', '--save-draft']), /选择一种模式/);
  await assert.rejects(runCli(['--title', '示例', '--brain-dump', '一段话', '--dry-run']), /单独生成/);
  await assert.rejects(runCli([...sample, '--accounts', 'a,b', '--update-media-id', 'sample', '--save-draft']), /一个账号/);
  assert.equal((await runCli([...sample, '--render-only'])).mode, 'render-only');
  const result = await runCli([...sample, '--dry-run']);
  assert.ok(result.accounts[0].dry_run);
  assert.match(result.accounts[0].payload.articles[0].content, /河岸书店/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('each bundled theme renders the sample offline without including local paths', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'article-themes-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected network'); });
  t.mock.method(console, 'log', () => {});
  const themes = await listThemes();
  const layouts = new Set();
  for (const theme of themes) {
    const file = join(dir, theme + '.html');
    const result = await runCli([...sample, '--render-only', '--theme', theme, '--output-html', file]);
    assert.equal(result.theme, theme);
    const html = await readFile(file, 'utf8');
    assert.match(html, /河岸书店/);
    assert.ok(!html.includes(process.cwd()) && !html.includes(dir));
    layouts.add(html);
  }
  assert.equal(layouts.size, themes.length);
  assert.equal(fetch.mock.callCount(), 0);
});

test('explicit draft creation and update address separate endpoints, never a publish endpoint', async t => {
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  for (const key of ['WECHAT_APP_ID','WECHAT_APP_SECRET','WECHAT_ACCESS_TOKEN']) process.env[key] = randomUUID();
  const paths = [];
  t.mock.method(console, 'log', () => {});
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const p = new URL(input).pathname;
    paths.push(p);
    if (p.endsWith('/add_material')) return Response.json({media_id: 'cover'});
    const data = JSON.parse(init.body);
    if (p.endsWith('/draft/add')) {
      assert.equal(data.articles[0].thumb_media_id, 'cover');
      return Response.json({media_id: 'example'});
    }
    assert.equal(data.media_id, 'example');
    return Response.json({errcode: 0});
  });
  const args = [...sample, '--article-type', 'news', '--cover-image', 'examples/preview.png', '--save-draft'];
  assert.equal((await runCli(args)).ok, true);
  assert.equal((await runCli([...args, '--update-media-id', 'example'])).ok, true);
  assert.deepEqual(paths, ['/cgi-bin/material/add_material', '/cgi-bin/draft/add',
    '/cgi-bin/material/add_material', '/cgi-bin/draft/update']);
});

test('sync reads the published source unless deliberately changed', () => {
  assert.equal(parseArgs([]).source, 'published');
  assert.equal(parseArgs(['--source','draft']).source, 'draft');
});
