<div align="center">

<img src="public/pets/owl-warm.png" alt="AT Pet" width="116" />

# AT Pet

**保留人最宝贵的时间，去感受世界。**

一款面向个人注意力主权的 **100% 纯本地 AI 浏览器扩展与伴生数字桌宠**（Chrome / Edge MV3），现已覆盖 **B 站 / 小红书 / 抖音网页版**。  
通过“投喂 / 纠偏”学习你的真实品味，在刷信息流与短视频时默默替你挡掉营销号、软广与洗脑 BGM——**零后端服务器、零 API 费用、隐私完全留在本地**。

[![Release](https://img.shields.io/badge/release-v0.3.5-38bdf8?style=flat-square)](https://github.com/Yadoon/ai-attention-filter-pet/releases/tag/v0.3.5)
[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-AT%20Pet-4285f4?style=flat-square)](https://chromewebstore.google.com/search/AT%20Pet)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-MV3-34d399?style=flat-square)](docs/USER_GUIDE.md)
[![Local AI](https://img.shields.io/badge/Local%20AI-WASM%20q8%20%2B%20Voiceprint%20%2B%20CLAP-a78bfa?style=flat-square)](docs/research/memory-benchmark-log.md)
[![Tests](https://img.shields.io/badge/Tests-52%20passed-22c55e?style=flat-square)](tests/engine.test.ts)
[![Benchmark](https://img.shields.io/badge/Benchmark-MicroLens--1M%20%26%20CHASM%20%26%20Audio-f59e0b?style=flat-square)](docs/research/memory-benchmark-log.md)

[快速开始](#-快速开始) · [效果演示](#-核心特性演示) · [客观评测](#-公开数据集客观评测microlens-1m) · [使用指南](docs/USER_GUIDE.md) · [更新日志](CHANGELOG.md)

</div>

---

## ✨ 为什么做 AT Pet？

传统推荐算法站在**平台和竞价流量**一边，为了拉长停留时间不断推送情绪垃圾、营销号与洗脑 BGM。  
**AT Pet 站在你（买方）这一边**：用本地轻量化模型在浏览器端建立只属于你的记忆与审美边界，让每一秒浏览时间都花在真正值得的内容上。

---

## 🎬 核心特性演示

### 1. 一键投喂：告诉桌宠你不喜欢什么
悬停任意视频卡片点击「投喂」，桌宠立刻吃掉并学习其语义特征（默认同步触发 B 站原生「不感兴趣」，支持 4 秒内一键撤销）。

<p align="center">
  <img src="docs/assets/feed.gif" alt="一键投喂演示" width="760" />
</p>

### 2. 自动语义过滤 & 无留白清理
基于本地 `bge-small-zh-v1.5 (q8)` 与 **Top-3 Hybrid 共识打分**，自动识别并拦截未见过的同类低质内容；准确度满意后可开启「直接移除已吃掉卡片」，网格丝滑补位不留白洞。

<p align="center">
  <img src="docs/assets/filt.gif" alt="自动语义过滤演示" width="760" />
</p>

### 3. 透明决策账单 & 误杀纠偏（CURATOR 自动排毒）
拒绝黑箱乱拦。支持「偷看原卡」与 4 步决策账单；点击「误杀纠偏」即刻放行并加入白库精确保护，同时对引发误杀的“毒样本”自动降权淘汰。

<p align="center">
  <img src="docs/assets/correct.gif" alt="误杀纠偏与白库保护演示" width="760" />
</p>

### 4. 悬停 600ms 静默试听预警 & 4 秒音轨防洗脑（CLAP / DSP）
鼠标悬停卡片 600ms 即可在后台静默预听前 12 秒音轨，遇到土嗨鼓点、洗脑循环或已拉黑 BGM 时，桌宠以纯视觉微表情提前预警；播放页支持 4 秒采集音轨指纹并开启本地 **CLAP 音频大模型** 进行同风格泛化。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/alert.gif" alt="悬停试听与桌宠预警演示" width="100%" /><br />
      <sub><b>悬停静默试听 & 纯视觉预警</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/music.gif" alt="4秒采集音轨指纹演示" width="100%" /><br />
      <sub><b>4 秒采集音轨指纹（硬拉黑 / 滥用降权）</b></sub>
    </td>
  </tr>
</table>

---

## 🧩 特性一览

| 模块 | 能力说明 |
| :--- | :--- |
| **三端信息流适配** | 支持 **B 站**（含隐藏首页大轮播图、播放页/全屏快捷听声与投喂按钮、SponsorBlock 跳过恰饭）、**小红书**（探索瀑布流 / `/red_video`）、**抖音网页版**（`/jingxuan` / 视频页），支持跨平台 `-0.04` 柔和共享记忆或独立记忆开关 |
| **本地 AI 引擎** | `Transformers.js` + `ONNX Runtime WASM (q8)`，多设备计算结果 100% 一致，严格 Fail-Open 不卡页面 |
| **v5 记忆治理与话术守卫** | **Top-3 Hybrid** 共识打分 + **B 站粗分区护栏** + **CURATOR** 净价值毒样本淘汰 + **45 天 SoftForget** 软遗忘 + 跨平台伪因果/鸡汤营销话术守卫 + 小窝可检索「已投喂样本」管理 |
| **AI 音色 & BGM 听觉守卫** | 64 维滑动窗口（2.2s）**AI 配音声纹引擎** + 经典语音/音乐判别器（SMD 自动分流人声与配乐）+ B 站首页点前流式预听 + MSE 解码层无感采音 + 本地 **CLAP** 泛化 + 统一 `联合 / 强拦 / 关` 策略 |
| **高清 6 姿态桌宠与缩放** | 512×512 高清 6 姿态透明精灵阵容（**皮卡丘 / 大肥鱼 / Claude大小姐 / GPT龙娘 Ⅰ·Ⅱ / 初音未来 / Gemini猫猫**）+ 原创水彩 **绒团鸮** 与 **百变粉团**；支持 **75%–220% 无级缩放**（默认 120%，悬停 `Alt+滚轮` 微调）与多图 / GIF / WebP / JSON 主题包导入导出 |
| **可解释性与云同步** | 统一手账色板遮罩枚举标签（语义/听觉/规则/手动）+ 「小窝藏品条」决策账单 + 固定公钥 Chrome 账号自动漫游 + Int8+Base64 量化音轨同步 + JSON 备份 |

---

## 📊 公开数据集客观评测（MicroLens-1M）

为了避免主观调参，项目内置了基于西湖大学公开数据集 **`MicroLens-1M_title.csv`**（1,131 条真实中文短视频标题，**剥离全部 `#标签` 防泄漏**）的离线评测脚本，任何开发者均可通过 `pnpm bench` 一键复现：

| 60 天口味漂移 + 毒样本注入策略（纯标题） | Precision | Recall | FPR（误杀率） | FAMA（漂移后准确率） | 毒样本误杀率 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `v0`: 旧默认单点 Max (`th=0.78`) | 52.3% | 4.8% | 1.46% | 93.1% | 0.83% |
| `v1`: 调优单点 Max (`th=0.56`) | 68.0% | 41.7% | 6.53% | 77.0% | 5.21% |
| **`v4`: CURATOR + Top-3 Hybrid + SoftForget（现行）** | **81.3%** | **40.6%** | **3.13%** | **90.3%** | **1.67%** |

> 完整实验记录与 2025–2026 个人 Agent 记忆前沿综述见 [docs/research/memory-benchmark-log.md](docs/research/memory-benchmark-log.md) 与 [docs/research/personal-agent-memory-survey-2026.md](docs/research/personal-agent-memory-survey-2026.md)。

---

## 🚀 快速开始

### 方式一：Chrome 应用商店安装（推荐，自动静默更新）
直接在 [Chrome 应用商店搜索 **AT Pet**](https://chromewebstore.google.com/search/AT%20Pet) 一键添加到 Chrome / Edge；装好后打开 B 站 / 小红书 / 抖音网页版，右下角出现桌宠即可开箱使用（默认已开启推广清理、伪因果话术与内置 AI 音色守卫）。

### 方式二：下载预编译 Release 包（免编译）
前往 [GitHub Releases](https://github.com/Yadoon/ai-attention-filter-pet/releases/latest) 下载最新的 `chrome-mv3.zip` 并解压，在 `chrome://extensions/` 开启「开发者模式」→「加载已解压的扩展程序」选择解压目录即可。

### 方式三：本地源码构建（开发者）
- 环境要求：Node.js `>= 18` & `pnpm`，Chrome 或 Edge 浏览器

```bash
# 1. 克隆仓库并安装依赖
git clone https://github.com/Yadoon/ai-attention-filter-pet.git
cd ai-attention-filter-pet
pnpm install

# 2. 构建生产包（输出至 .output/chrome-mv3）
pnpm build
```

打开 Chrome / Edge 访问 `chrome://extensions/`：
1. 开启右上角 **「开发者模式」**；
2. 点击 **「加载已解压的扩展程序」**，选择 **`.output/chrome-mv3`**；
3. 打开 [B 站首页](https://www.bilibili.com/)，右下角出现桌宠即可开始使用。

### 常用开发与验证命令
```bash
pnpm typecheck        # TypeScript 严格类型检查
pnpm test             # 运行单元测试与持久化回归测试
pnpm bench:memory     # 运行 MicroLens-1M 离线客观评测（首次自动下载数据集）
pnpm bench:xhs-softad # 运行 NeurIPS 2025 CHASM 小红书软广评测
pnpm bench:audio      # 运行 AI 音色 / 语音-音乐判别离线评测
pnpm bench:all        # 运行全部离线客观评测
pnpm build            # 构建生产版 Chrome MV3 扩展
```

---

## 🗺️ Roadmap

- [x] **v0.1.0**：B 站全链路适配、v4 记忆引擎（CURATOR + Top-3 Hybrid + SoftForget）、决策账单、音轨防洗脑（DSP / CLAP）、SponsorBlock、跨设备 Chrome 云同步、MicroLens-1M 客观评测基准
- [x] **v0.2.0**：v5 粗分区护栏、记忆体检面板、手账 `PetThemePack` UI 与 17 套原创透明底桌宠精灵
- [x] **v0.3.0 – v0.3.4**：小红书 / 抖音网页版三端覆盖、MSE 解码层无感听歌与 12 柱实时音谱、**AI 音色声纹 + 营销话术联合守卫**、B 站播放页/全屏快捷听声与投喂、**512px 六姿态桌宠全家桶**（皮卡丘 / 大肥鱼 / Claude大小姐 / GPT龙娘 Ⅰ·Ⅱ / 初音未来 / Gemini猫猫）与 **75%–220% 无级缩放**、多图/GIF 主题包工坊、CHASM & 音频客观评测基准、Chrome Web Store 上架材料与隐私政策
- [ ] **v0.4.0**：已收录配乐页面联动（自动静音 / 切下一条）、周报战报图、社区规则包分享
- [ ] **Long-term**：面向移动端（Android 无障碍悬浮宠）与买方决策个人 Agent 演进

---

## 📚 文档导航

- [完整使用指南（安装、调参、云同步、FAQ）](docs/USER_GUIDE.md)
- [版本更新日志（CHANGELOG）](CHANGELOG.md)
- [隐私政策（中英文）](docs/PRIVACY.md) · [商店上架材料清单](docs/STORE_LISTING.md)
- [离线记忆 Benchmark 实验记录](docs/research/memory-benchmark-log.md) · [小红书软广 Benchmark 日志](docs/research/xhs-softad-benchmark-log.md) · [音频/音色 Benchmark 日志](docs/research/audio-voiceprint-benchmark-log.md)
- [个人 Agent 记忆前沿论文调研（2025–2026）](docs/research/personal-agent-memory-survey-2026.md)
- [技术架构设计文档](docs/design.md)

## 许可证

本项目自有源代码采用 [MIT 许可证](LICENSE)。该许可不涵盖项目的美术素材（含桌宠图像、图标和截图）、名称、标志或其他品牌元素。第三方代码、依赖和素材不在本项目的 MIT 授权范围内，仍适用其各自的许可或权利声明。
