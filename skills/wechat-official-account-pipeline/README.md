# 公众号长文工作流

把作者的一段口述变成一篇有观点、有证据、有行动建议的公众号长文。适合自己写过几篇文章，想把找材料、写作、排版和复盘连起来的人。

[14 步编辑清单](references/workflow.md) · [Skill 入口](SKILL.md) · [素材](examples/brief.md) → [提纲](examples/outline.md) → [成稿](examples/article.md) · [English](#english-quick-start)

## 想先看看写法

没有公众号也能开始。打开上方三个示例，留意主张是怎样从“通知要清楚”变成“写到人能找到座位”的。文章里没有虚构到场人数，也不需要给助手微信账号。

![本地示例，左侧切换主题，右侧查看排版](examples/preview.png)

## 在 Codex 里用

如果你已安装 Skill 安装器，可把下面这句话交给 Codex。

> 请从 GitHub 的 axing22/axing-skills 仓库安装 skills/wechat-official-account-pipeline 这个 Skill。已有同名版本时保留原件，先告诉我差异。

也可以手动安装。下面的命令适用于 macOS 或 Linux，遇到同名目录时会保留原件。已经下载仓库就跳过第一行，在仓库根目录操作。

```sh
git clone https://github.com/axing22/axing-skills.git
cd axing-skills
dest="${CODEX_HOME:-$HOME/.codex}/skills/wechat-official-account-pipeline"
mkdir -p "$(dirname "$dest")"
if mkdir "$dest"; then
  git archive HEAD:skills/wechat-official-account-pipeline | tar -x -C "$dest"
fi
```

重新打开 Codex 会话。也可以在其他支持 Agent Skills 的助手里加载本目录的 `SKILL.md`，保留相对目录结构。

**给助手的第一条指令**

> 用 $wechat-official-account-pipeline 帮我写公众号长文。我想表达的观点是……读者是……我的素材是……请先核实证据，再给标题、提纲和正文。缺少的数字不要补。最后只给我本地预览，不连公众号。

## 看本地预览

使用 Node.js 22.12+ 和 npm。从仓库根目录执行下面三行。已经在含 `package.json` 的 Skill 目录时，从第二行开始。首次安装依赖需要联网。

```sh
cd skills/wechat-official-account-pipeline
npm ci --ignore-scripts
npm run preview
```

用浏览器打开 `out/preview.html`，切换四种示例排版。写作与此示例都不需要微信或模型密钥。

将你信任的文章另存为 `article.md`，从以下命令开始。内文图片相对路径按运行命令的目录解析。将 HTML 放在与原稿相同的位置，或相应调整图片路径。

```sh
node scripts/wechat_draft_pipeline.mjs --list-themes
node scripts/wechat_draft_pipeline.mjs --render-only \
  --title "你的标题" --markdown-file article.md \
  --theme focus-green --output-html article.html
```

生成的是适用于正文的 HTML 片段。需要从已有富文本导出稿转换时，用 `--html-file article.html` 替换 Markdown 输入。只渲染自己信任的材料。不要直接打开未经审阅的第三方 HTML 或让脚本读取未知文件路径。

## 保存到自己的公众号

**下面的存稿步骤可选。** 你需要自己的公众号开发凭据、相应接口权限以及允许调用接口的网络环境。预览不受这些条件限制。

1. 在本地复制 [配置模板](.env.example) 为 `.env`，填写自己的账号信息。也可从环境变量传入。不要把凭据发给聊天助手或提交到 Git。
2. 先预演。核对标题、正文、图片路径及留言设置。模拟请求不会上传或验证真实图片。真实存稿会把封面及相应素材传给微信。
3. 逐篇保存，记下返回的 `media_id`。写入超时先去草稿箱查重。确认没有人工改动后，才可使用 `--update-media-id` 更新自己的单篇草稿。多篇合辑请在后台单独处理。

```sh
# 仅检查请求，使用仓库中的教学样稿
node scripts/wechat_draft_pipeline.mjs --dry-run \
  --title "排版练习" --markdown-file examples/article.md
```

准备好自己的 `article.md` 和 `cover.png`，确认允许写入后再运行以下命令。**这会创建草稿，无群发或发表操作。**

```sh
node scripts/wechat_draft_pipeline.mjs --save-draft --article-type news \
  --title "你的标题" --markdown-file article.md --cover-image cover.png \
  --theme focus-green
```

将返回的草稿标识保存在本机环境变量 `DRAFT_ID`，在本地核对以下结果。回读输出含正文，请勿公开粘贴。

```sh
npm run verify:draft -- --media-id "$DRAFT_ID"
```

核对标题、正文、配图顺序、封面、摘要和阅读原文链接。脚本的普通留言开关与自动精选是两件事。原创、自动精选、赞赏和创作来源按实际内容和账号要求在微信后台确认。未返回或没看到的项目保留为未核实。

## 其他用法

- **贴图草稿**　`--article-type newspic --images 01.png,02.png` 配合简短的 Markdown 文案使用。首图为封面，正文转纯文本。先加 `--dry-run`，要写入时才换成 `--save-draft`。
- **可选模型调用**　已配置模型密钥且明确愿意把口述传给相应服务时，使用 `--generate-only --title "..." --brain-dump-file notes.txt --output-markdown out/draft.md`。需自行配置 `WECHAT_WRITER_PROVIDER`（openai 或 deepseek）和对应密钥，可能产生费用。先审稿再单独渲染或存稿。
- **已发布文章归档**　配置自己的微信账号后，`npm run sync:articles -- --source published --limit 5 --dry-run` 联网只读列表。去掉 `--dry-run` 写入本地 `out/archive/`。图片可能仍为远程链接，重要素材需另行留存。指定独立输出目录可避免不同批次共用索引。
- **发布后整理**　参照清单第 12–14 步记录反馈、学习手改、整理版本。公开版没有自动删除、定时触发或后台常驻程序。

## 测试与问题定位

```sh
npm test
npm run help
```

测试使用模拟接口。遇到账号权限或 IP 白名单错误时，先检查自己的公众号开发配置，不要重复提交。提交问题时提供 Node 版本、运行模式和脱敏错误码，不附个人稿件、标识或凭据。

## English quick start

This skill helps an author turn an idea into a Chinese article for a WeChat Official Account. Start with [the example](examples/article.md). From this folder, use Node.js 22.12+ to run `npm ci --ignore-scripts`, then `npm run preview`. Open `out/preview.html` and switch themes. No API key is required for this example.

To use the writing workflow with an agent, load [SKILL.md](SKILL.md) with the accompanying references. Draft writes require your own WeChat credentials and an explicit `--save-draft` flag. Review the result in your account. No automatic publishing or deletion is provided.

[合集首页](../../README.md) · [MIT](../../LICENSE)
