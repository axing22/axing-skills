import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { renderMarkdown, styleWechatHtml } from './wechat_draft_pipeline.mjs';

const root = new URL('../', import.meta.url);
const article = await fs.readFile(new URL('examples/article.md', root), 'utf8');
const raw = renderMarkdown(article);
const title = '活动通知，最好写到人能找到座位';
const themes = [
  ['focus-green', '青绿', '#13684e'], ['deep-reading', '深读', '#986132'],
  ['tech-note', '笔记', '#3b62a1'], ['compact-wechat', '紧凑', '#42484d']
];
const buttons = [], pages = [];
for (const [i, [themeName, name, color]] of themes.entries()) {
  const content = await styleWechatHtml(raw, title, { themeName });
  buttons.push('<button aria-pressed="' + (i === 0) + '" style="--ink:' + color + '">' + name + '</button>');
  pages.push('<div class="page"' + (i ? ' hidden' : '') + '>' + content + '</div>');
}

const html = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · 本地排版预览</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f1f0e8;color:#182e26;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
main{display:grid;grid-template-columns:41% 51%;gap:8%;width:min(89%,1090px);margin:0 auto;align-items:start}
aside{padding:66px 0 36px;position:sticky;top:0}
.label,small{font:600 12px/1.6 ui-monospace,monospace;letter-spacing:.09em}
.label{color:#126248;display:flex;align-items:center;gap:11px}
.label:before{content:"";height:12px;width:12px;border-radius:50%;background:#e76731}
h1{font:800 clamp(36px,4.4vw,54px)/1.18 "Songti SC","STSong",serif;margin:36px 0 22px;letter-spacing:-.025em}
h1 em{font-style:normal;color:#126248}
.intro{font-size:17px;line-height:1.9;max-width:360px;margin:0 0 38px;color:#465950}
small{display:block;color:#566d60;margin-bottom:13px}
button{background:transparent;border:1px solid #bfcac1;border-radius:6px;font-weight:500;line-height:1.5;font-family:inherit;font-size:15px;cursor:pointer;padding:10px 12px;color:#213d32}
button:before{content:"";display:inline-block;width:.7em;height:.7em;margin-right:.45em;background:var(--ink);border-radius:100%}
button[aria-pressed=true]{background:var(--ink);color:white;border-color:var(--ink)}
button[aria-pressed=true]:before{background:#fff}
button:focus-visible{outline:3px solid #c25420;outline-offset:3px}
nav{display:flex;gap:8px;flex-wrap:wrap}
footer{font-size:13px;color:#56685e;line-height:1.8;margin-top:31px}
article{margin:33px 0;background:white;padding:38px 39px;box-shadow:0 10px 36px #213b3111;border-radius:5px}
h2.headline{font-weight:650;font-size:25px;line-height:1.4;margin:0 0 12px;color:#141f19}
.kicker{font-size:14px;color:#738078;margin-bottom:25px}
@media(max-width:880px){main{display:block;width:min(94%,640px)}aside{position:static;padding:25px 6px 0}h1{font-size:29px;margin:16px 0}h1 br{display:none}.intro{display:none}small{font-size:12px;margin-bottom:8px}button{font-size:14px;padding:9px 8px}nav{gap:6px}footer{margin:13px 0 0}article{margin:16px 0;padding:24px 17px}h2.headline{font-size:22px}}
</style>
<main><aside>
<div class="label">AXING SKILLS　/　01</div>
<h1>写活动通知，<br><em>多走最后几步。</em></h1>
<p class="intro">一份口述，两条通知。看看同一个观点，怎样从读者站在门口的那一刻讲起。</p>
<small>选一种排版</small><nav aria-label="切换排版主题">${buttons.join('')}</nav>
<footer>公众号长文工作流 · 本地示例<br>仅供预览，不会上传或发布。</footer>
</aside><article><h2 class="headline">${title}</h2><div class="kicker">读书会手记　·　虚构示例</div>${pages.join('')}</article></main>
<script>
const buttons = [...document.querySelectorAll('button')];
const pages = document.querySelectorAll('.page');
buttons.forEach((button, i) => button.onclick = () => buttons.forEach((b, j) => {
  b.setAttribute('aria-pressed', String(i === j));
  pages[j].hidden = i !== j;
}));
</script></html>`;
const output = new URL('out/preview.html', root);
await fs.mkdir(new URL('out/', root), { recursive: true });
await fs.writeFile(output, html);
console.log('本地预览已生成', fileURLToPath(output));
