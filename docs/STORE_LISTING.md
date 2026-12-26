# Chrome Web Store 上架材料

## 基本信息

- **名称**：AT Pet
- **类别**：效率工具 / Productivity
- **语言**：简体中文（可补英文）
- **隐私政策 URL**：`https://github.com/Yadoon/ai-attention-filter-pet/blob/main/docs/PRIVACY.md`（需先推送到 GitHub）
- **建议首次可见性**：不公开（Unlisted），自用与小范围验证通过后再转公开

## 简介（≤132 字符）

在浏览器本地运行的 AI 注意力过滤器：学习你的品味，淡化 B 站/小红书/抖音里的营销号与洗脑 BGM，并陪伴你的桌面小宠物。

## 详细描述

AT Pet 是一个完全在浏览器内本地运行的内容偏好助手，支持 B 站、小红书、抖音网页版。

**它能做什么**
- 你对内容点“投喂 / 纠偏”，它在本地学习你的真实偏好（支持随时检索与删除已投喂样本）；
- 对不想看的内容加遮罩（可随时撤销、不会删除平台内容）；
- 识别并提醒反复出现的洗脑 BGM 与常见 AI 营销号配音音色；
- B 站视频可跳过商业推广片段（SponsorBlock，可关闭）；
- 内置多套 512×512 六姿态高清桌面宠物，支持 75%–220% 缩放与自定义图片/GIF 导入。

**隐私**
- 没有开发者服务器，不收集你的数据，无广告、无统计、无追踪；
- 学习到的数据保存在本地，并仅通过浏览器自带的账号同步在你自己的设备间同步；
- 首次使用需要下载开源模型文件（约数十到上百 MB，缓存后不再下载）。

**说明**
本扩展为第三方工具，与 B 站、小红书、抖音无关联。仅对你自己浏览的页面做本地显示调整。

## 权限用途（商店“权限理由”栏逐条填写）

| 权限 | 用途 |
|---|---|
| `storage` | 保存你的设置、规则与学习到的偏好；并通过浏览器同步在你自己的设备间同步 |
| `offscreen` | 创建离屏文档，在其中运行本地的 ONNX/WebGPU 模型推理与 IndexedDB 向量检索（Manifest V3 的 service worker 无法承担） |
| 主机权限 `*.bilibili.com`、`*.xiaohongshu.com`、`*.douyin.com` | 在这些站点读取已显示的卡片信息并显示遮罩/桌宠，这是扩展的核心功能 |
| 主机权限 `hdslb.com`、`bilivideo.com/.cn`、`xhscdn.com`、`douyinvod.com`、`zjcdn.com`、`snssdk.com`、`byteimg.com`、`ibytedtos.com` | 上述平台自己的媒体/图片 CDN。仅用于获取视频开头一小段（≤2 MB）做本地音频分析（识别洗脑 BGM）。后台仅允许向这些域名发起请求 |
| 主机权限 `huggingface.co`、`*.hf.co`、`hf-mirror.com` | 首次使用时下载开源模型文件并缓存到本地，不发送浏览数据 |
| 主机权限 `bsbsb.top` | SponsorBlock 镜像：仅发送视频 ID 哈希的前 4 位（k-匿名），查询商业推广片段，可在设置中关闭 |
| `content_security_policy` 中 `wasm-unsafe-eval` | 运行本地 WebAssembly（ONNX Runtime）推理。所有脚本随包发布，不加载远程代码 |
| 在页面主环境（MAIN world）运行的脚本 | 仅在 B 站首页读取推荐列表接口的返回，用于在页面渲染前识别要淡化的卡片；不上传、不修改账号数据。另有脚本在抖音/小红书读取页面自身的媒体流用于本地音频分析 |

## 数据使用披露（商店“隐私规范”表单）

勾选建议：
- **网站内容**（页面文本/图片/视频/链接）：是 —— 仅本地处理，不传输给开发者。
- **用户活动**（点击“投喂/纠偏”）：是 —— 仅本地与浏览器同步。
- 其余（个人身份信息、健康、财务、认证、位置、通讯）：否。

三项声明均勾选：
- 不会向第三方出售用户数据；
- 不会将数据用于与单一用途无关的目的；
- 不会将数据用于信用评估或贷款。

**单一用途描述**：在 B 站、小红书、抖音网页版上，按用户个人偏好在本地过滤信息流内容。

## 截图与图标清单

- [x] 图标 128×128：绒团鹄简笔图标，已接入（`public/icon/`，源图 `docs/art/characters/owl-line/finals/owl-icon-1024.png`）
- [x] 截图（1280×800，已生成于 `docs/store/screenshots/`）：① 首页遮罩 ② 投喂按钮与小窝卡片 ③ 小窝面板。可再补一张设置面板
- [ ] 小宣传图 440×280（可选）

## 提交流程

### 方式 A：GitHub Actions 自动发布（推荐，配置一次后永久生效）

本项目已在 `.github/workflows/build.yml` 中接入 `wxt submit`。配置好以下 4 个 GitHub Repository Secrets 后，每次只需推送版本 tag（如 `git tag v0.3.4 && git push origin v0.3.4`），CI 会自动：**类型检查 + 单元测试 → 打包发布 GitHub Release（含固定 `key`）→ 自动以 `CWS=1` 重新打包并上传提审至 Chrome Web Store**。

1. **本地一键获取凭据**：在项目根目录运行：
   ```bash
   pnpm submit:init
   ```
   按交互提示选择 **Chrome Web Store**，脚本会引导你在 Google Cloud Console 开启 Chrome Web Store API 并生成 OAuth 凭据，结果保存在本地 `.env.submit`（已加入 `.gitignore`，不会提交）。
2. **填入 GitHub Secrets**：打开 GitHub 仓库 → **Settings → Secrets and variables → Actions → New repository secret**，依次添加 5 个值：
   - `CHROME_PUBLISHER_ID`（Chrome 开发者后台 →「账号 / Account」页里的发布者 ID，或后台网址 `devconsole/<PUBLISHER_ID>/` 中的 UUID）
   - `CHROME_EXTENSION_ID`（商店后台 URL 里的 32 位扩展 ID）
   - `CHROME_CLIENT_ID`
   - `CHROME_CLIENT_SECRET`
   - `CHROME_REFRESH_TOKEN`
3. **验证配置（不真提审）**：在 GitHub 仓库 **Actions → Build & Package Chrome Extension → Run workflow**，勾选 `submit_cws` 和 `dry_run` 跑一次，绿色通过即配置成功。
4. **日常发版**：
   ```bash
   # 1. 递增 package.json 中的 version 并提交合并到 main
   # 2. 打 tag 并推送（自动发 GitHub Release + 自动提交 Chrome 商店审核）
   git tag v0.3.4
   git push origin v0.3.4
   ```

> 若尚未配置这 4 个 Secrets，打 tag 时工作流会自动跳过商店提审并打印 warning，不影响 GitHub Release 正常发布。

### 方式 B：手动打包上传（首次上架或临时兜底）

1. 使用 `CWS=1` 生成商店专用包（省略 `manifest.key`，避免商店拒收）：
   - PowerShell：`$env:CWS="1"; node scripts/copy-ort.mjs; .\node_modules\.bin\wxt.cmd zip; $env:CWS=$null`
   - macOS / Linux：`CWS=1 pnpm zip`
2. 开发者后台上传 `.output/ai-attention-filter-pet-<version>-chrome.zip`，在“商店信息 → 隐私规范”填写上表；
3. 可见性选“不公开”或“公开”；
4. 首次上传后可在“程序包”页复制商店分配的公钥，替换 `wxt.config.ts` 的 `key`，使本地开发版与商店版共用同一扩展 ID；
5. 每次提交递增 `package.json` 版本号。

## 审核风险提示

- 描述里避免“屏蔽广告”“绕过”等措辞，使用“个性化内容过滤”“注意力工具”；
- 商店对“主机权限过宽”会追问，上表已逐项说明；
- 首次审核通常需要数天。
