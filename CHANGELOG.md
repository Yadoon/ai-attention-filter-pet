# Changelog

All notable changes to **AT Pet** will be documented in this file.

## [v0.3.5] - 2026-12-29

将 B 站 **智能识声与投喂卡片 UI** 完整统一至 **抖音与小红书**，三端全量接入 **AI 配音声纹守卫与 SMD 语音/音乐自动分流**，并升级 **Chrome Web Store API v2 自动提审流水线**。

### Added
- **三端统一卡片智能识声 UI & 语音/音乐自动分流**
  - 抖音与小红书卡片操作按钮全面升级为与 B 站一致的 3 柱动态波形 SVG 按钮（`afp-wave-btn`）与爪印 `投喂` 胶囊，采集音频时同步展示随桌宠皮肤着色的呼吸听声光环。
  - 抖音与小红书全面接入 AI 配音声纹采集与实时拦截（`MATCH_VOICEPRINT`），点击卡片识声按钮自动依据 4Hz 音节调制判别器（SMD）分流纯人声至 AI 音色库、配乐至 BGM 库，并在 5 秒撤销条中支持一键原子改存另一库（`CONVERT_AUDIO_SAMPLE`）。
  - 抖音与小红书 BGM 指纹匹配统一补齐 `!isLikelySpeechOnly` 门控，避免纯口播视频误触发配乐拦截。
- **Chrome Web Store API v2 自动提审脚本**
  - 新增 `scripts/submit-cws.mjs`，并将 `.github/workflows/build.yml` 迁移至 Chrome Web Store API v2（为全部上传/查询请求加上 30s/90s `AbortSignal.timeout` 超时保护）。

### Changed
- **Popup 设置页一致性打磨**：清理 `src/entrypoints/popup/App.tsx` 中的系统 Emoji 杂讯，将 AI 音色策略按钮与悬浮抽屉统一为 `联合 | 强拦 | 关` 三态控件。
- **文档同步**：更新 `README.md` Roadmap 至 `v0.3.0 – v0.3.4` 实际完成状态。

### Fixed
- **抖音日期文本误识别为视频标题**：`src/adapters/douyin.ts` 的 `isJunkTitle()` 过滤 `11月11日`、`2025年12月13日`、`3天前`、`昨天` 等日期/相对时间文本，避免污染语义记忆样本。

## [v0.3.4] - 2026-12-27

修复 **B 站音色/配乐改存原子性** 与 **手动采集音色的 JSON 备份 / Chrome 云同步**，新增 **克制版更新提醒**、**GitHub Actions 自动提交 Chrome 商店流水线**，并重绘优化 **大肥鱼** 与 **皮卡丘** 六姿态精灵。

### Added
- **克制版扩展内更新提醒**（零新增权限）
  - 升级完成后，下次打开桌宠「小窝」顶部展示一次性平滑升级轻横幅（含更新日志链接，点 `×` 关闭不再打扰）。
  - 手动解压安装版每 24 小时最多静默检查一次 GitHub Latest Release，发现新版时提示下载覆盖更新（商店版自动静默更新，不发额外请求）。
  - 设置页底部新增当前版本号与更新日志入口。
- **GitHub Actions 自动发布 Chrome Web Store**
  - `.github/workflows/build.yml` 接入 `wxt submit`，推送 `v*` tag 自动完成类型检查、单元测试、GitHub Release 发布，并以 `CWS=1` 重新打包自动上传提交 Chrome 商店审核。

### Changed
- **桌宠美术优化**：重绘优化 **大肥鱼（DeepSeek 鲨鱼）** 与 **皮卡丘** 全套 6 姿态高清透明底精灵。

### Fixed
- **B 站「改存为音色 / 改存为配乐」原子事务化**：新增 `CONVERT_AUDIO_SAMPLE` 与 `convertAudioSampleAtomic()`，在单次 Dexie 读写事务内先写目标表再删源表，任意步骤失败自动完整回滚，前端严格校验返回结果并在失败时保留原记录。
- **手动采集 AI 音色纳入 JSON 备份与 Chrome 云同步**：`EXPORT_DATA` / `IMPORT_DATA` 完整支持 `voiceprints` 表（单次事务）；Chrome 云同步新增 `afp_sync_vp_0..2` Int8 量化分片与 `tombstones.vp` 删除墓碑；新增 `tests/data-ops.test.ts` 与 `tests/sync-codec.test.ts` 端到端回归测试。

## [v0.3.3] - 2026-12-26

新增 **AI 配音声纹与营销话术联合守卫**、**B 站播放页/全屏快捷采集按钮**、**512×512 六姿态高清桌宠阵容**、**75%–220% 无级桌宠缩放**，以及多图/GIF 主题包工坊升级。

### Added
- **L3 AI 配音声纹 & 语音/音乐自动分流引擎**
  - 新增 64 维滑动窗口（2.2s / 1.1s 步长）说话人声纹引擎（`src/engine/voiceprint.ts`）与内置 AI 音色预设（`src/engine/voiceprint-presets.default.json`，支持 `联合 / 强拦 / 关` 独立策略）。
  - 实现基于 4Hz 音节调制能量与静音停顿比的语音/音乐判别器（SMD），卡片一键「听声」自动分流纯人声至 AI 音色库、配乐至 BGM 库，并在 5 秒撤销提示条上支持一键改存另一库。
  - 新增跨平台伪因果/鸡汤营销话术结构规则（`src/engine/signal-rules.default.json`）与音频客观评测基准 `pnpm bench:audio`（[docs/research/audio-voiceprint-benchmark-log.md](docs/research/audio-voiceprint-benchmark-log.md)）。
  - B 站首页支持点前流式 128 KB DASH 音频预听（自动跳过 CORS 预检并带 `412`/`429` 冷却），BGM 与 AI 音色库统一为 `联合 | 强拦 | ×` 行交互。
- **B 站播放页 & 全屏快捷按钮 + 小窝已投喂样本管理**
  - 在 B 站视频播放页工具栏与全屏/网页全屏右上角新增波形「听声」与爪印「投喂」快捷按钮。
  - 小窝页新增可折叠、可搜索、分页（20 条/页）的「已投喂样本」管理器，支持硬删除并同步云端墓碑。
- **512×512 六姿态高清桌宠阵容 & 无级缩放**
  - 新增/重制 7 套 512×512 透明底六姿态精灵（`idle / curious / happy / listening / disgusted / sleeping`）：**皮卡丘**、**大肥鱼**、**Claude大小姐**、**GPT龙娘 Ⅰ / Ⅱ**、**初音未来**（耳机指挥棒听歌 + 靠葱待机打盹）、**Gemini猫猫**（异色瞳古灵精怪猫耳少女），并统一手账色板与 1.8px 线性借代图标。
  - 新增持久化桌宠缩放配置 `petScale`（`75%–220%`，默认 **`120%`**，滑块步进 `5%`，悬停 `Alt + 滚轮` 步进 `10%`）。
  - 自定义皮肤工坊升级至 `512×512`，支持多姿态图片、动态 GIF/WebP 与 `at-pet-theme-pack/v2` JSON 主题包导入导出。
- **Chrome Web Store 打包支持**
  - `wxt.config.ts` 新增 `CWS=1` 环境变量开关，商店打包时自动省略 `manifest.key`。

### Fixed
- 用 `AudioWorkletNode` 替换已弃用的 `ScriptProcessorNode`，并将 CDN 媒体请求改为 `credentials: 'omit'`，消除 Chrome 扩展控制台警告与 PCDN CORS 报错。
- 统一卡片拦截遮罩为单枚举命中标签（`语义命中 / 听觉命中 / 规则命中 / 手动投喂`）与皮肤 `uiTokens` 色板，理清小窝 / 记忆 / 设置三页边界。
- 修复「今日藏进小窝」计数回跳与自动预听队列中桌宠听歌姿态频繁闪烁的问题。

## [v0.3.2] - 2026-12-20

### Added
- **B 站首页隐藏大轮播图**：隐藏首页左上角 `.recommended-swipe` 轮播框，并清零网格子元素按序号附带的 `margin-top`，使各行卡片对齐。
- **Chrome Web Store 上架准备**：
  - 新增中英文隐私政策 [docs/PRIVACY.md](docs/PRIVACY.md) 与上架材料清单 [docs/STORE_LISTING.md](docs/STORE_LISTING.md)。
  - 新增绒团鹄简笔扩展图标（`public/icon/16..128.png`）与 3 张 1280×800 商店截图（`docs/store/screenshots/`）。
  - `wxt.config.ts` 增加 `version_name`（含 git 短哈希）与 `dev` 模式下 `(dev)` 名称后缀。

### Fixed
- **宠物睡觉计时**：状态机每次切换（吃、吐、听音乐、嫌弃、开心、好奇、睡醒）都会重置 60 秒打盹倒计时；自主 `idle ↔ turn` 巡视与进入睡觉本身不重置。开始「偷听中」时同步清除 `sleeping` 等状态类。
- **媒体中转安全限制**：`background.ts` 的 `fetchMediaRangeAsBase64` 仅允许请求已声明的平台与 CDN 域名。

## [v0.3.1] - 2026-12-04

新增原创旗舰互动皮肤 **🌸 百变粉团（Puff-Morph）**——7 套同画风水彩立绘、跨屏卡片「灵魂吸入」物理飞行动画，以及主动投喂命中标志分区的克制动态变身。

### Added
- **原创水彩皮肤「百变粉团（Puff-Morph）」与 7 套透明立绘**
  - 实装 7 张 `256×256` 无白边手绘水彩精灵：`puff-morph-base.png`（原味粉团）、`puff-morph-inhale.png`（张大嘴吸气）、`puff-morph-dj.png`（音浪耳机）、`puff-morph-ad.png`（软广纸袋）、`puff-morph-melon.png`（吃瓜报童帽）、`puff-morph-game.png`（电玩发带与复古手柄）、`puff-morph-sleep.png`（星星针织睡帽），配套暖樱宣纸色板与文档 [docs/art/characters/puff-morph/spec.md](docs/art/characters/puff-morph/spec.md)。
- **三端跨屏卡片「灵魂吸入」动画**
  - 在 B 站 / 小红书 / 抖音主动点击卡片「藏进小窝 / 🐾 投喂」时，百变粉团自动朝向目标卡片张大嘴蓄力吸气，原卡片封面残影沿加速曲线拉长飞入嘴中，纯视觉零文字气泡干扰。
- **克制的动态复制变身机制**
  - 仅在用户**主动点击投喂**且命中标志分区/主题（软广带货 / 电玩游戏 / 吃瓜娱乐 / 晚安深夜 / 音浪音乐）时切换形态，后台自动过滤不频繁闪变；「偷听中」自动戴耳机、闲置 60 秒打盹自动戴睡帽，点击「放回首页」后还原原味粉团。

## [v0.3.0] - 2026-12-03

**AT Pet** 正式迈入 **B 站 / 小红书 / 抖音三端覆盖** 时代：新增小红书与抖音网页版适配、**MSE 解码层无感听歌旁路 + 12 柱实时音谱图**、**Pet Life 伴生状态机与小窝藏品箱**、**自定义宠物主题包工坊**，以及 NeurIPS 2025 小红书软广公开评测基准。

### Added
- **小红书 & 抖音网页版全链路适配**
  - 新增小红书探索页（瀑布流零塌陷遮罩）与 `/red_video` 适配（`src/adapters/xiaohongshu.ts`、`src/entrypoints/xiaohongshu.content.ts`）。
  - 新增抖音网页版精选列表（`/jingxuan`）与视频播放页适配（`src/adapters/douyin.ts`、`src/entrypoints/douyin.content.ts`），支持跨平台 `-0.04` 柔和衰减共享记忆与「各平台独立记忆」开关。
- **MSE 解码层音频旁路 & 实时「偷听中」音谱体验**
  - 新增 `MAIN` 环境 `SourceBuffer.prototype.appendBuffer` 音频旁路（`src/entrypoints/mse-audio-proxy.content.ts`），覆盖抖音与小红书：支持全程静音无感采音、首屏回放缓存、零额外网络请求、免疫 CORS/403，并配合后台 `FETCH_MEDIA_RANGE` 作为直链兜底。
  - 三端列表卡片右上角新增 **`🎵 BGM`** 精准收录按钮，悬停即可直接收录当前卡片配乐；单视频播放页悬停宠物展示 **`🎧 正在听：《标题》`** + **`🎵 收进小窝`** / **`🔖 记一笔`**。
  - 新增宠物 **`● 偷听中`** 呼吸状态胶囊（含 8.5s 防卡死看门狗）与悬停 **12 柱真实 FFT 实时音谱图**。
- **宠物生命感、轻养成与自定义主题包工坊**
  - 新增 **Pet Life 状态机**：悬停歪头、摸头/右键爱心、拖拽惯性倾斜与 `localStorage` 位置记忆、60 秒闲置打盹 `Zzz`、定时巡视，并支持抽屉自动避边防越界。
  - 新增 **小窝藏品箱**（持久化记录、点击标题直达原页、一键「放回首页」并清理白库冲突）。
  - 新增 **绒团鸮 Lv.1→6 轻养成进度与 6 枚进化徽章**，以及 **自定义宠物工坊 v0**（支持导入本地 PNG/WebP 自动缩放 `256×256`、4 套手账色板、3 种动效风格，以及 `.json` 主题包导入导出）。
  - 1:1 精修还原原稿 **3/4 歪头微笑水彩绒团鸮** 透明立绘（`public/pets/owl-warm.png`），优化角标外移避让与柔和接地阴影。
- **小红书软广客观评测基准（NeurIPS 2025 CHASM）与规则解耦**
  - 新增可复现评测命令 `pnpm bench:xhs-softad`、`pnpm bench:memory`、`pnpm bench:all`（内置 pure-Node `CHASM` 数据集自动拉取），并归档评测日志 [docs/research/xhs-softad-benchmark-log.md](docs/research/xhs-softad-benchmark-log.md)。
  - 将外显信号规则抽离为独立配置 [src/engine/signal-rules.default.json](src/engine/signal-rules.default.json)，支持运行时热切换。

### Fixed
- 修复第三方扩展注入的 `<img alt="download">` 污染抖音与小红书卡片标题的问题。
- 修复抖音卡片将纯时长/指标拼接文本（如 `45:406005`）误识别为视频标题的问题。
- 修复被「留在首页」放行的卡片无法再次手动藏进小窝的对称清理问题。
- 修复宠物拖至屏幕左侧或顶部时抽屉弹出越界的问题。

## [v0.2.0] - 2026-12-02

**AT Pet** 品牌与体验全面升级版本：引入 **v5 分区护栏语义引擎**、**记忆体检面板**、**可插拔 `PetThemePack` 手账换肤体系**，并首批实装 **17 套原创透明底桌宠精灵**。

### Added
- **v5 语义记忆引擎与 B 站粗分区护栏**
  - 新增 `src/engine/bilibili-zones.ts` 10 大粗分区映射与同分区 `+0.03` / 跨分区 `-0.06` 护栏，避免跨领域字面相近误伤。
  - 在西湖大学 `MicroLens-1M` 公开数据集评测下，Recall 从 `40.6%` 提升至 **`51.5%`**，Precision 从 `81.3%` 提升至 **`82.9%`**，F1 达 **`63.5%`**。
- **记忆体检面板（Memory Health）**
  - 在抽屉「记忆」页直观展示 **长期慢记忆 / 短期快记忆 / 软遗忘 / 已退役毒样本** 实时分布，支持一键清理已退役样本或手动恢复单条样本权重。
- **声明式 `PetThemePack` 手账 UI 与「小窝藏品」交互闭环**
  - 悬浮抽屉重构为 **3-Tab 手账结构（`小窝 / 记忆 / 设置`）**，全面由 15 项 `--at-*` CSS 变量与 16px 统一线性借代 SVG 纹章驱动，切换宠物即时同步全局色板、卡片遮罩与藏品小票。
  - 决策详情升级为纸质锯齿票尾的 **「小窝藏品条（Decision Receipt）」**。
  - 全站文案升级为温和无贬损的动物藏宝叙事（`偷偷藏进了小窝 / 翻出来看 / 留在首页`），并为推广卡片遮罩补齐一键 **`翻出来看`** 恢复入口。
- **17 套原创透明底精灵正式实装**
  - **绒团鸮 1→6 进化系**：绒团鸮（默认）、星砂鸮、梦绒鸮、苔芽鸮、霜眠鸮、雷鸣鸮、墨镜鸮，以及沙漏小鸮、书签鸮、棉羽雪鸮。
  - **莲梦貘系列**：莲梦貘、墨尾貘、荷舟貘。
  - **生态通感伙伴**：静叶豚、便签刺猬、钢笔狐、云朵沙漏（同时保留经典皮肤向下兼容），配套 3 列图鉴皮肤选择器。
- **B 站视频页右侧非视频特殊卡片收纳**
  - 在「顺手藏起直播 / 番剧 / 课堂 / 游戏卡片」开关下，新增对 `.video-page-special-card-small`、`.video-page-game-card-small`、`.video-page-operator-card-small`、`.video-page-live-card-small` 的可逆折叠支持。
- **美术管线与规范沉淀**
  - 新增 [docs/art/ART_BIBLE.md](docs/art/ART_BIBLE.md)、[docs/art/UI_STYLE_GUIDE.md](docs/art/UI_STYLE_GUIDE.md)、可交互原型 [docs/art/ui-prototype.html](docs/art/ui-prototype.html) 及项目级美术指导 Skill（`.agents/skills/at-pet-art-direction/SKILL.md`）。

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
