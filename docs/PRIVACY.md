# AT Pet 隐私政策 / Privacy Policy

最后更新 / Last updated: 2026-12-20

AT Pet（以下简称“本扩展”）是一个在浏览器内本地运行的注意力过滤工具，适用于 B 站、小红书、抖音网页版。本扩展**没有自己的服务器，开发者不会收集、接收或存储你的任何数据**。

## 1. 本扩展读取什么

仅在你访问 `bilibili.com`、`xiaohongshu.com`、`douyin.com` 时，读取页面上已显示的内容卡片信息，用于判断是否需要过滤：

- 标题、标签、作者名称与 ID、时长、播放统计、封面链接；
- 在你启用相关功能时，视频的背景音乐片段（用于识别洗脑 BGM），音频在浏览器本地分析，**不上传**。

## 2. 数据存放在哪里

| 数据 | 位置 | 说明 |
|---|---|---|
| 你“投喂/纠偏”过的内容的文本向量、关键词规则、作者黑白名单、BGM 指纹、设置 | 浏览器本地（IndexedDB / `storage.local`） | 仅存在于你的设备上 |
| 上述数据的精简副本（标题摘要、规则、量化指纹、设置） | 浏览器账号同步（`chrome.storage.sync`） | 由浏览器按你登录的 Google/Edge 账号同步到你自己的其他设备。受浏览器同步设置控制；开发者无法访问 |

卸载扩展或在设置中清空数据，即可删除这些数据。

## 3. 本扩展会发起哪些网络请求

| 目的地 | 内容 | 目的 |
|---|---|---|
| `huggingface.co`、`hf-mirror.com` | 请求公开的模型文件（首次使用时下载并缓存到本地） | 下载本地推理所需的开源模型。**不发送你的浏览数据** |
| `bsbsb.top`（SponsorBlock 镜像） | 视频 ID 的 SHA-256 哈希**前 4 位**前缀 | 查询视频里的商业/自我推广片段。使用 k-匿名前缀，服务器无法得知你具体看的是哪个视频。可在设置中关闭「SponsorBlock」 |
| B 站 / 小红书 / 抖音及其 CDN | 带你当前登录状态的公开媒体请求 | 获取视频开头一小段（≤2 MB）用于本地音频分析。仅请求上述平台自己的域名 |

除上述外，本扩展不向任何第三方发送数据，不含广告、分析、遥测或追踪代码。

## 4. 我们不做什么

- 不出售、出租、共享你的数据；
- 不读取你的账号、密码、私信或支付信息；
- 不使用远程代码：所有脚本均随扩展包发布；
- 不将数据用于与本扩展功能无关的用途。

## 5. 权限说明

见 [STORE_LISTING.md](./STORE_LISTING.md) 中的“权限用途”。

## 6. 联系

问题与反馈：<https://github.com/Yadoon/ai-attention-filter-pet/issues>

---

## English summary

AT Pet runs entirely in your browser. There is no developer-operated server and the developer does not collect your data. It reads the visible card metadata (title, tags, author, duration) on Bilibili, Xiaohongshu and Douyin pages to filter content locally. Learned data is stored locally and, via the browser's own `chrome.storage.sync`, synced between your own devices. Network requests: open-source model files from Hugging Face (no browsing data sent), a 4-character hash prefix of the video ID to a SponsorBlock mirror (k-anonymity, can be disabled), and short media-range requests to the platforms' own CDNs for local audio analysis. No ads, analytics, telemetry, or remote code.
