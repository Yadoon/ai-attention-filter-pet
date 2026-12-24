# Design: AI TTS Voiceprint & Pseudo-Causal Slop Rhetoric Filtering

- **Branch**: `feat/tts-voiceprint-slop-rhetoric`
- **Status**: Draft / Proposal
- **Target Scenario**: 精准拦截高频使用固定 AI 合成男声/女声（如剪映/Edge-TTS/豆包等爆款解说音色）的财经、政治、宏观“车轱辘话 / 伪因果大棋党”营销号内容，同时尽量避免误伤正常科普或深度分析视频。

---

## 1. 现状诊断：为什么当前版本无法覆盖？

对照当前代码库（`audio-fingerprint.ts`、`signals.ts`、`signal-rules.default.json`、`offscreen/main.ts`），现有能力在该场景下存在 3 个结构性缺口：

| 维度 | 当前实现 | 针对“AI 配音 + 伪因果财经政经”的盲区 |
| :--- | :--- | :--- |
| **音频 L1（物理风格）** | `analyzeAudioStyle()` 检测 107–150 BPM 重鼓点与短周期循环，并带 `isLikelySpeechOnly` 门控 | 财经/政经口播基本为纯人声或轻铺底音乐，会被 `isLikelySpeechOnly` 直接放行。 |
| **音频 DSP 声纹** | `computeBgmFingerprint()`（64 维）在 `buildBandEdges()` 中将 `300–850 Hz` 人声主共振峰权重压低至 `0.65` | 设计目标是“抗口播干扰、抓 BGM”，恰好反向削弱了人声音色特征，无法区分不同 TTS 说话人。 |
| **音频语义模型（CLAP）** | `Xenova/clap-htsat-unfused`（512 维） | CLAP 是通用环境音/音乐语义模型，不是说话人验证（Speaker Verification）模型；不同 AI 音色与真人解说在 CLAP 空间高度混叠。 |
| **文本信号规则** | `signal-rules.default.json` 仅配置了 `xiaohongshu` 软广种草规则 | `bilibili` 与 `douyin` 规则为空；财经政经车轱辘话每天换实体词（美联储/石油/汇率/地缘），纯靠 L2 `bge-small-zh` 单条投喂泛化较慢，且视频时长多在 1–8 分钟，不触发 `< 90s` 短视频惩罚。 |
| **跨模态融合** | 文本 L1/L2 与音频 BGM 检测彼此独立 | 无法实现“命中烂大街 AI 音色（软惩罚） + 命中伪因果话术（软惩罚） ⇒ 联合秒杀”的低误伤组合策略。 |

---

## 2. 总体方案设计

采用 **三模块解耦 + 跨模态融合** 的设计，复用现有静音抓音管道（B 站悬停 DASH 抓音 / 抖音 & 小红书 MSE 旁路）与 Offscreen 推理架构：

```mermaid
flowchart LR
    A["视频卡片 / 播放流"] --> B["文本与元数据"]
    A --> C["静音抓音管道<br/>(DASH / MSE / AudioTap)"]

    B --> D["L1/L2 文本语义<br/>+ 伪因果话术规则包"]
    C --> E["轻量人声 VAD<br/>(筛除静音与纯 BGM)"]
    E --> F["声纹提取器<br/>DSP (MFCC+F0) / 可选 Neural SV"]
    F --> G["本地声纹库<br/>(支持多样本质心)"]

    D --> H["跨模态融合判定"]
    G --> H
    H --> I{"判定结果"}
    I -->|block 强拦声纹| J["直接拦截 / 遮罩 / 提示"]
    I -->|penalty 声纹 + 话术/L2| J
    I -->|未达阈值| K["放行 (正常科普不误伤)"]
```

---

## 3. 模块详细设计

### 3.1 模块 A：TTS / 说话人声纹引擎（Voiceprint Engine）

新增 `src/engine/voiceprint.ts`，与 `audio-fingerprint.ts` 共用同一份解码后的 mono PCM（一次解码、零额外网络请求）。

1. **轻量人声活动检测（Speech VAD）**
   - 帧长 `32ms`（`hop = 16ms`），过滤静音帧与纯低频/纯音乐帧：
     - 帧 RMS 能量高于自适应底噪阈值；
     - 人声主频带能量比 $E_{150\text{–}3400\text{Hz}} / E_{\text{total}} \ge 0.62$；
     - 过零率（ZCR）落在清/浊音合理区间。
   - 拼接至少 `1.5s`（目标 `3.0s`）的连续人声有效帧再进入特征提取；若整段不足 `1.0s` 人声则跳过声纹比对。

2. **双轨声纹提取（与 BGM 的 DSP / CLAP 对称）**
   - **轨道 1：零模型 DSP 声纹（默认开启，耗时 < 5ms，64 维 L2 归一化向量）**
     - **MFCC 声道共振峰统计（39 维）**：26 组梅尔滤波器（`80–4000 Hz`）→ 13 维 MFCC（去 C0 音量分量）的均值（12 维）+ 标准差（12 维）+ 一阶差分 $\Delta\text{MFCC}$ 标准差（12 维）+ 频谱质心/滚降/平坦度（3 维）。
     - **基频 F0 统计特征（9 维）**：自相关 / YIN 估计浊音帧基频（男声 `75–180 Hz`，女声 `165–320 Hz`），提取 F0 中位数、均值、标准差、IQR、偏度、浊音占比、基频斜率抖动。
       - *设计依据*：AI TTS 音色（如剪映云熙、磁性男声、财经女声）的声道共振峰包络与 F0 分布极其稳定，与真人自然口播差异显著。
     - **高频合成伪影特征（16 维）**：`3.5k–8kHz` 细分子带能量比与谐波-噪声比（HNR）近似，用于区分不同 TTS 声码器的高频特征。
   - **轨道 2：可选本地神经网络声纹（Opt-in，`enableVoiceprintNeural`，高精度抗 BGM 铺底）**
     - 在 Offscreen 中按需加载轻量 ONNX 说话人嵌入模型（候选：`onnx-community/wespeaker-voxceleb-resnet34-LM` 或 `Xenova/wavlm-base-plus-sv` q8，~15–30 MB，远小于 CLAP），输出 192/256 维 L2 归一化说话人嵌入。
     - 当背景有中等音量铺底 BGM 时，Neural SV 的抗噪分离能力明显优于纯 DSP。

3. **多样本质心（Multi-shot Centroid）**
   - 同一个 AI 音色在不同视频中可能叠了不同 BGM 或不同语速。
   - 每条声纹记录支持追加 1–5 个样本，按归一化向量求均值并重新 L2 归一化保存为 `centroid`，并记录 `sampleCount`。

---

### 3.2 模块 B：伪因果 / 车轱辘话修辞信号包（Rhetoric Slop Signal Pack）

扩展 `src/engine/signal-rules.default.json` 与 `src/engine/signals.ts`：

1. **原则：拦截“修辞骨架”，绝不按领域实体词一刀切**
   - 不直接惩罚“美联储 / 黄金 / 中东 / 汇率 / 政策”等中性主题词；
   - 专门识别营销号高频使用的**廉价因果、大棋党确定性、情绪恐吓双段体**结构。

2. **规则分组（可独立开关：`enableSlopRhetoricGuard`）**
   - **伪因果 / 廉价真相钩子（`causal-slop`，`+0.05`）**：
     `/(背后(的)?(真正)?(真相|原因|逻辑|阴谋)|底层逻辑|一盘大棋|早就注定|其实很(简单|可怕)|看懂的人都(沉默|懂)了|真相(太|令人)(残酷|扎心)|细思极恐)/i`
   - **宏大叙事恐吓 / 变天模板（`macro-doom-hype`，`+0.05`）**：
     `/(彻底(变天|崩了|完了|慌了|坐不住)|大洗牌|史诗级|历史性(转折|时刻)|风暴(来袭|前夜)|最大赢家|收割(全球|全世界)|全面崩盘|一夜蒸发)/i`
   - **疑问 + 强行定性双段体（`pseudo-qa-frame`，`+0.05`）**：
     `/(为什么|为何|凭什么).{2,20}[？?].{0,16}(原来|竟然|因为|背后|真相|一文|彻底讲透|看懂)/i`
   - **泛财经/政经搬运号命名特征（`slop-finance-author`，`+0.04`）**：
     `/(财经|金融|商业|经济|时政|国际|宏观|资本|财商|思维)(说|谈|聊|评|洞察|观察|逻辑|笔记|日记|大视野|研究院|解码|密码)/i`

3. **组合加权（Combo Boost）与防误伤保护**
   - 单条命中仅加 `+0.04 ~ +0.05`，单独不足以把无关内容推过 L2 阈值；
   - **同时命中 ≥ 2 组修辞规则**时，额外触发组合加权 `+0.06`（总上限受 `maxPlatformDelta` 约束）；
   - 保留已有的 **已关注 UP 豁免**、**白库 UP 保护（`-0.10`）**、**高赞率 / 高弹幕率保护**、**深度长视频保护（`>= 15 分钟` 降权 `-0.04`）**。

---

### 3.3 模块 C：跨模态融合判定（Cross-Modal Fusion）

声纹锚点支持两种策略（复用现有 `severity: 'block' | 'penalty'` 语义）：

1. **`block`（强拦音色）**：
   - 只要音频声纹相似度 $\ge T_{\text{voice}}$（DSP 建议默认 `0.86`，Neural SV 建议默认 `0.72`），无论标题是什么，直接触发拦截/遮罩/悬停警告。
   - 适合用户明确“只要听到这个 AI 声音就生理不适”的场景。
2. **`penalty`（软惩罚 + 跨模态联动）**：
   - 声纹命中时，向当前卡片的综合判定注入 `voicePenaltyDelta = +0.22`；
   - 若同时命中 **伪因果话术规则** 或 **已有财经/政经负向 L2 锚点**，总分直接越过阈值触发拦截；
   - 若该视频是用同款 AI 音色讲解软件教程/科普且无话术命中，则保持放行。

---

## 4. 存储、配置与消息协议变更

### 4.1 IndexedDB (`src/storage/db.ts`)
升级 `PetDatabase` 至 `version(3)`，新增 `voiceprints` 表（与 `bgmFingerprints` 隔离，避免维度与检索空间混淆）：

```ts
export interface VoiceprintRecord {
  id: string;
  label: string;                       // 例如 "AI财经男声" / "AI政经女声"
  severity: 'block' | 'penalty';
  embedder: 'dsp' | 'neural';
  embedding: number[];                 // L2 归一化质心向量
  sampleCount: number;                 // 已融合的样本数（支持追加样本）
  sourceItemId?: string;
  createdAt: number;
  updatedAt: number;
}
```

### 4.2 配置项 (`src/types/item.ts` — `FilterConfig`)
- `enableVoiceprintGuard: boolean`（默认 `true`）
- `enableVoiceprintNeural: boolean`（默认 `false`，可选下载 ~20MB 本地声纹模型）
- `enableSlopRhetoricGuard: boolean`（默认 `true`，控制伪因果/车轱辘话修辞规则包）

### 4.3 消息协议 (`src/types/messages.ts`)
- `ADD_VOICEPRINT`（新建或向指定 `voiceprintId` 追加样本更新质心）
- `REMOVE_VOICEPRINT`
- `MATCH_VOICEPRINT`（可与 `MATCH_BGM_FINGERPRINT` 合并或并行调用，减少 IPC 往返）

### 4.4 UI / 交互入口
- 悬浮宠物快捷菜单 / 视频页菜单：在现有「🎵 记住这个 BGM」旁新增 **「🎙️ 记住这个 AI 声音」**；
- 录制流程：采集 3–4s 人声 → VAD 校验有效人声时长 → 弹窗命名（预设快捷标签：`AI财经男声` / `AI政经女声`）+ 选择策略（`直接屏蔽` / `配合话术联合屏蔽`）+ 支持「追加到已有音色」；
- Popup 管理页：新增「AI 声纹库」列表与「伪因果话术守卫」开关。

---

## 5. 分阶段实施计划

- **Phase 1（立即可用，零模型下载）**：
  1. 实现 `src/engine/voiceprint.ts`（Speech VAD + 64 维 MFCC/F0/HNR 声纹 + 质心融合 + 单元测试）；
  2. 扩展 `signal-rules.default.json` 与 `signals.ts`（加入伪因果/大棋党修辞规则包 + Combo Boost + 单元测试）；
  3. 接入 `db.ts (v3)`、`offscreen/main.ts` 与 B 站/抖音内容脚本的悬停预检 + 播放检测；
  4. 增加宠物 UI「记住这个 AI 声音」入口与 Popup 管理面板。
- **Phase 2（高精度抗噪升级，按需开启）**：
  1. 选型并集成轻量 ONNX 说话人嵌入模型（`enableVoiceprintNeural`）；
  2. 扩展 `sync-codec.ts` 支持声纹库跨设备同步；
  3. 构建小型评测集（`scripts/bench-voiceprint.mjs` / `bench-slop-rhetoric.mjs`）校准默认阈值，确保高召回且低误伤。
