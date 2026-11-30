# 个人 Agent 记忆系统前沿论文与算法调研（2025–2026）

> 归档日期：2026-11-30｜面向 **AT Pet** 的前沿算法选型与 MVP 验证路线。

## 一、2025–2026 的核心范式转移

过去两年（以早期事件记事本、基础 Mem0、朴素向量 RAG 为代表）的第一代记忆系统，核心思路是 **“无限追加 + 向量召回”**，实战中暴露三大硬伤：
1. **偏好漂移与过时记忆污染（Conflict Blindness）**；
2. **记住与遗忘耦合**（未区分稳定品味与临时意图）；
3. **写时大模型开销与幻觉污染**。

2025 年底至 2026 年的 arXiv 前沿研究及工业界（Claude Code Auto-Dream、OpenAI Dreaming V3）已明确转向：**选择性遗忘（Selective Forgetting）+ 快慢双速偏好建模（Fast/Slow Dynamics）+ 端侧有界净价值治理（Resource-Bounded Governance）+ 昼夜双轨睡眠巩固（Dreaming）**。

## 二、代表前沿论文与算法

- **PAMU** (*Preference-Aware Memory Update for Long-Term LLM Agents*, Oct 2025)：滑动窗口（SW）捕捉短期波动 + 指数移动平均（EMA）维持长期品味。
- **VARS** (*User Preference Modeling for Conversational LLM Agents: Weak Rewards*, `arXiv:2603.20939`, Mar 2026)：双向量空间（长期品味 + 短期会话）+ 隐式弱标量奖励在线更新。
- **Multi-Layered Memory Architectures** (`arXiv:2603.29194`, Mar 2026)：工作/情景/语义三层记忆 + 保持正则化抑制语义漂移。
- **Memora Benchmark** (*From Recall to Forgetting*, Apr 2026)：跨月评测基准，提出 **FAMA（Forgetting-Aware Memory Accuracy）** 指标，专门惩罚死抱过时偏好的 Agent。
- **SF-AMS** (*Strategic Forgetting for Structured Memory*, May 2026)：效用驱动存活机制（使用频率 + 冗余度 + 时间信号）。
- **FSFM** (*Biologically-Inspired Selective Forgetting*, Apr 2026)：海马体索引 + 艾宾浩斯遗忘曲线。
- **CURATOR / Forget to Improve** (Jun 2026)：面向端侧设备的 **每字节净价值（收益 − 误杀伤害）** 治理框架（KEEP / SHARE / TRUST）。
- **TrustMem** (*Learning Trustworthy Memory Consolidation*, Jun 2026)：记忆变更校验器，防止反思整合引入幻觉污染。
- **Retrieval-Driven Memory Reconsolidation** (Sep 2026)：检索后根据真实反馈动态重构记忆权重与拓扑。
- **AgentMemRec** (Oct 2026)：将记忆检索形式化为预算受限的推荐排序问题，消除写时 LLM 开销。

## 三、公开基准数据集

- **MicroLens**（`westlake-repl/MicroLens`）：含真实中文短视频标题（`MicroLens-1M_title.csv`）、封面、音频与大规模真实用户交互序列。
- **KuaiRand / KuaiRec**（`chongminggao/KuaiRand`）：百万级去偏短视频曝光，显式包含 `is_hate`、完播率、停留时长等反馈信号。
- **PrefEval**（`amazon-science/PrefEval`，ICLR）：3,000 条跨 20 主题显式/隐式偏好评测对。
- **PersonaMem v1–v3**（`bowen-upenn/PersonaMem`）：数千动态用户画像与隐式偏好演化基准。
- **LongMemEval**（ICLR）& **Memora**（2026）：跨多会话长期记忆与过时偏好遗忘基准。
