# 阿星的 Skills

我把自己反复用到的工作方法整理成了可以带走的 Skill。每个目录都可以单独使用，配有一份说明、一个完整例子和能自己验证的结果。

[认识阿星](https://axing22.com/) · [个人站的 Skills 栏目](https://axing22.com/#skills) · [MIT](LICENSE)

## 01　公众号长文工作流

**手里有个观点，写出来却像一份功能清单？** 先让 AI 追问这个判断靠什么成立。拿一份真实材料说明问题，再决定怎么写、配什么图、结尾请读者做什么。

[在线试读四种排版](https://axing22.com/wechat-preview) · [打开使用指南](skills/wechat-official-account-pipeline/) · [读 14 步写作方法](skills/wechat-official-account-pipeline/references/workflow.md) · [看样稿原文](skills/wechat-official-account-pipeline/examples/article.md)

![公众号长文工作流的实际排版预览](skills/wechat-official-account-pipeline/examples/preview.png)

### 先试一句话

把 [SKILL.md](skills/wechat-official-account-pipeline/SKILL.md) 和 [写作方法](skills/wechat-official-account-pipeline/references/workflow.md) 交给支持文件的 AI 助手，附上你的材料。也可以直接安装下方的 Skill。

> 我想写一篇文章，讲为什么活动通知要写清楚“到了以后往哪走”。材料在 examples/brief.md。先提炼一句论点，拿两份通知做对照。没有实际统计，别编改写后的到场率。给我标题、提纲和成稿，只做本地预览。

### 在电脑上看排版

装好 Git 和 Node.js 22.12 或更新版本，运行以下命令。安装依赖需要联网，示例排版无需微信或模型密钥。

```sh
git clone https://github.com/axing22/axing-skills.git
cd axing-skills/skills/wechat-official-account-pipeline
npm ci --ignore-scripts
npm run preview
```

浏览器打开 `out/preview.html`。想换成自己的文章、安装到 Codex、配置公众号或核对草稿，见[完整指南](skills/wechat-official-account-pipeline/README.md)。

### 分享范围

这里发布的是通用版本。你保留自己的账号、素材和审核权。脚本默认不对外发布，不会清理你的微信草稿。请勿将自己的密钥、文章原件或后台截图提交到仓库。

---

**English** · A collection of reusable agent skills by [A-Xing](https://axing22.com/en#skills). The first skill is a Chinese editorial workflow for WeChat Official Accounts. Follow the commands above for a local preview. No API keys are needed for the sample. [English quick start](skills/wechat-official-account-pipeline/README.md#english-quick-start).

原创内容按 [MIT License](LICENSE) 开源。第三方依赖沿用各自许可。
