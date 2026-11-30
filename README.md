# AT Pet

**保留人最宝贵的时间，去感受世界。**

AT Pet 是一款面向个人注意力主权的 **纯本地 AI 浏览器扩展与伴生数字桌宠**（Chrome / Edge MV3）。通过极低摩擦的“投喂 / 误杀纠偏”交互学习你的真实品味，结合 **本地 WASM 语义向量 + CURATOR 净价值记忆治理 + 外显信号融合 + 音轨防洗脑（DSP / CLAP）+ 恰饭片段自动跳过**，在刷 B 站信息流时默默替你挡掉营销号、洗脑 BGM 与注意力噪音。

- 📖 **完整使用指南**：[docs/USER_GUIDE.md](docs/USER_GUIDE.md)
- 📋 **版本发布说明**：[CHANGELOG.md](CHANGELOG.md)
- 📊 **公开数据集客观评测记录**：[docs/research/memory-benchmark-log.md](docs/research/memory-benchmark-log.md)
- 🧠 **个人 Agent 记忆前沿调研**：[docs/research/personal-agent-memory-survey-2026.md](docs/research/personal-agent-memory-survey-2026.md)
- 🏗️ **技术架构设计**：[docs/design.md](docs/design.md)

---

## 核心特性（v0.1.0）

- **100% 本地隐私推理（0 后端、0 运维成本）**：基于 WXT + Chrome MV3 Offscreen + `Transformers.js`（统一 `WASM + q8` 保证多设备打分完全一致）+ `IndexedDB`，所有浏览数据与偏好留在本地。
- **v4 记忆与打分引擎（经 MicroLens-1M 公开数据集验证）**：
  - **Top-3 Hybrid 共识打分**：有效抑制单点噪声，1% 误杀率下泛化召回率相对单点 Max-Sim 提升 **+42%**；
  - **CURATOR 净价值毒样本自愈**：记录每条样本的命中收益与误杀惩罚，净值为负的毒样本自动退役（毒样本误杀率降低 **3 倍以上**）；
  - **45 天 SoftForget 软遗忘**：未反复命中的临时快记忆自然退役，长期慢记忆稳定保留，口味漂移后准确率（FAMA）达 **90.3%**；
  - **白库精确放行 + 排斥保护**：点过「误杀纠偏」的视频按 BV 号无条件放行，绝不再拦。
- **可解释决策账单（Decision X-Ray）**：点击任何被拦卡片的拦截理由，展开 4 步决策账单（负样本对比 / 白库保护 / 外显体检 / 最终公式），黑箱变透明。
- **音轨防洗脑与悬停试听**：支持 Audio L1 物理风格守卫（土嗨鼓点 / 洗脑循环 / 烂大街 BGM）、4 秒录指纹、可选本地 **CLAP 音频大模型** 风格泛化，以及 600ms 悬停静默 12 秒试听预警。
- **Bilibili SponsorBlock**：自动跳过众包标记的恰饭/硬广片段。
- **跨设备云同步与备份**：固定扩展公钥实现多台 Chrome 自动漫游，支持字段级 LWW 配置合并、90 天墓碑防复活、Int8+Base64 量化音轨同步，以及完整 JSON 导出/导入。
- **伴生桌宠交互**：支持皮卡丘 / 守护球皮肤切换、自由拖拽、纯视觉听歌/嫌弃微表情，以及可选的「直接移除已吃掉卡片」无留白网格折叠模式。

---

## 快速开始

```bash
# 安装依赖
pnpm install

# 类型检查
pnpm typecheck

# 单元测试（17 个用例）
pnpm test

# 离线公开数据集 Benchmark（首次运行自动下载 MicroLens-1M 中文标题集）
pnpm bench

# 构建生产包（输出在 .output/chrome-mv3）
pnpm build
```

构建完成后，在 Chrome / Edge 地址栏打开 `chrome://extensions/`：
1. 开启右上角 **「开发者模式」**；
2. 点击 **「加载已解压的扩展程序」**；
3. 选择本仓库下的 **`.output/chrome-mv3`** 目录即可使用。

> 详细功能说明、调参建议与常见问题请阅读 [docs/USER_GUIDE.md](docs/USER_GUIDE.md)。

---

## 目录结构

```text
├── docs/
│   ├── USER_GUIDE.md                              # 完整使用文档
│   ├── design.md                                  # 架构设计文档
│   └── research/                                  # 2026 记忆系统前沿综述 & MicroLens 评测记录
├── scripts/
│   ├── bench-memory.mjs                           # MicroLens-1M 离线客观评测脚本 (pnpm bench)
│   └── copy-ort.mjs                               # ONNX Runtime WASM 运行时拷贝脚本
├── src/
│   ├── adapters/                                  # 站点适配器（B 站 DOM / 折叠 / 遮罩）
│   ├── engine/                                    # L1 规则、L2 v4 记忆打分、外显信号、音轨指纹、SponsorBlock
│   ├── entrypoints/
│   │   ├── background.ts                          # MV3 Service Worker 与 Chrome Sync 调度
│   │   ├── bilibili-feed-proxy.content.ts         # 首页推荐接口过滤（推广/非视频楼层）
│   │   ├── bilibili-hydration-probe.content.ts    # MAIN-world Vue 3 Hydration 探针
│   │   ├── bilibili.content.ts                    # B 站内容脚本、悬停试听与交互编排
│   │   ├── offscreen/                             # 本地 WASM (bge-small-zh & CLAP) 推理与 IndexedDB
│   │   └── popup/                                 # 工具栏快捷弹窗
│   ├── storage/                                   # Dexie 数据库 & Chrome Sync 量化分片编解码
│   ├── types/                                     # 统一数据模型与 RPC 消息协议
│   └── ui/                                        # Shadow DOM 伴生桌宠抽屉、皮肤与决策账单
├── tests/                                         # 单元测试（引擎 + 同步编解码）
└── CHANGELOG.md                                   # 版本发布记录
```
