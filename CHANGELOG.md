# Changelog

All notable changes to **AT Pet** will be documented in this file.

## [v0.1.0] - 2026-11-30

**AT Pet** 首个完整闭环里程碑版本：实现纯本地 AI 注意力过滤、可解释决策、音轨防洗脑、跨设备云同步与客观 Benchmark 验证体系。

### Added
- **v4 记忆与语义打分引擎（经 MicroLens-1M 公开数据集验证）**
  - 新增 **Top-3 Hybrid 共识打分**（`0.45 * top1 + 0.55 * mean(top3)`），在 1.0% 误杀率预算下泛化召回率较单点 Max-Sim 相对提升 **+42%**。
  - 新增 **CURATOR 净价值毒样本淘汰闭环**：追踪每条负样本的 `hitCount` 与 `spitCount`，点击「误杀纠偏」时自动重罚贡献负样本，净值为负的毒样本自动退役（毒样本误杀率降低 **3 倍以上**）。
  - 新增 **45 天 SoftForget 软遗忘**：未反复证实的临时快记忆自然退役，长期慢记忆持续保留，60 天口味漂移准确率（FAMA）达 **90.3%**。
  - 新增 **白库精确放行**（按 BV 号与精确标题无条件放行）与 **历史高权重负样本精确命中**。
- **B 站全链路适配与可解释交互**
  - 首页推荐接口过滤（推广 / 直播 / 番剧 / 漫画楼层）、MAIN-world Vue 3 Hydration 探针（彻底解决 B 站顶栏丢失）。
  - 4 步可视化 **「皮卡丘决策账单（Decision X-Ray）」**、卡片调试模式打分徽章、偷看原卡与误杀纠偏。
  - 可选 **「🧹 直接移除已吃掉卡片」** 开关（默认关闭，自动定位 CSS Grid 外层单元无白洞补位）。
  - **外显参数融合**：结合已关注 UP 主豁免、UP 主历史投喂次数、点赞/弹幕率与视频时长动态微调灰区分数。
- **音轨防洗脑与恰饭跳过**
  - Audio L1 物理风格守卫（土嗨鼓点 / 洗脑循环 / 内置烂大街 BGM 名单）与零均值化 64 维 DSP 指纹。
  - 可选本地 **CLAP 音频大模型**（512 维风格泛化）+ 4 秒录指纹 + 600ms 悬停卡片静默 12 秒预听预警。
  - 集成 **Bilibili SponsorBlock** 自动跳过众包标记的恰饭片段。
  - 伴生桌宠皮肤切换（皮卡丘 / 守护球）与纯视觉听歌/嫌弃微表情。
- **跨设备云同步与备份**
  - 固定扩展公钥 `manifest.key` 实现多台 Chrome 账号自动漫游，支持「仅拉取」与「双向同步」。
  - 支持 **字段级 LWW 配置合并**、**90 天删除墓碑防复活**、以及 **Int8+Base64 量化压缩音轨同步**（保真度 `> 0.999`）。
  - 支持完整本地 JSON 导出与导入（自动清洗旧格式样本）。
- **离线客观评测基准与研究归档**
  - 新增 `pnpm bench`（[scripts/bench-memory.mjs](scripts/bench-memory.mjs)），自动拉取西湖大学 `MicroLens-1M_title.csv` 真实中文短视频标题集并复现算法对比。
  - 归档 [docs/USER_GUIDE.md](docs/USER_GUIDE.md)、[docs/research/memory-benchmark-log.md](docs/research/memory-benchmark-log.md) 与 [docs/research/personal-agent-memory-survey-2026.md](docs/research/personal-agent-memory-survey-2026.md)。

### Fixed
- 统一 `bge-small-zh-v1.5` 与 `CLAP` 推理后端为 **`WASM + q8`**，彻底规避 `WebGPU + q8` 反量化精度崩坏导致的不相关标题相似度虚高，并附带旧向量与旧阈值一次性自动迁移。
- 清理首页推荐接口 `rcmd_reason`（如 `1万点赞`）混入向量文本的噪声，并加入一次性旧样本清洗迁移。
- 修复封面纯数字/时长文本被误提取为视频标题的问题。
