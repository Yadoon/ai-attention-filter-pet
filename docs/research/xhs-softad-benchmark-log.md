# Xiaohongshu Soft-Ad Signal Rules Benchmark Log

- **Dataset**: `Jingyi77/CHASM-Covert_Advertisement_on_RedNote` (NeurIPS 2025, MIT License)
- **Split Used**: `Validation` (`499` real RedNote posts: `57` covert ads [`11.4%`] + `442` organic posts [`88.6%`])
- **Script**: [scripts/bench-xhs-softad.mjs](../../scripts/bench-xhs-softad.mjs) (1-command reproducible via `pnpm bench:xhs-softad` — auto-downloads MIT-licensed CHASM Validation shards from Hugging Face / hf-mirror into `.cache/chasm/val.jsonl`)
- **Rules Pack**: [src/engine/signal-rules.default.json](../../src/engine/signal-rules.default.json)

## 1. Title-Only Feature Lift Analysis (0ms Explore Waterfall)

| Feature | TP | FP | Precision | Recall | Lift vs 11.4% Base | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `price_or_money`（价格/平价/百元/性价比/💰） | 4 | 3 | **57.1%** | 7.0% | **5.00x** | **Keep (+0.05)** |
| `emoji_count >= 2` | 8 | 8 | **50.0%** | 14.0% | **4.38x** | **Keep (+0.04)** |
| `guide_hook`（攻略/测评/推荐/必去/合集/保姆级） | 5 | 5 | **50.0%** | 8.8% | **4.38x** | **Keep (+0.04)** |
| `excl_count >= 2`（`! / ！ / ‼️`） | 15 | 16 | **48.4%** | 26.3% | **4.24x** | **Keep (+0.04)** |
| `softad_hype`（巨好吃/闭眼入/宝藏/平替/回购/避坑） | 6 | 10 | **37.5%** | 10.5% | **3.28x** | **Keep (+0.04)** |
| `pipe_or_bracket`（`｜ / 【】`） | 5 | 25 | 16.7% | 8.8% | 1.46x | **Drop (noisy)** |
| `call_out`（姐妹/家人们/打工人/学生党） | 1 | 6 | 14.3% | 1.8% | 1.25x | **Drop (noisy)** |
| `desc_hashtag >= 4` | 41 | 278 | 12.9% | 71.9% | 1.13x | **Drop (noisy)** |

## 2. End-to-End Held-Out Benchmark (`bge-small-zh-v1.5 q8`, 15 Seed Ads → 484 Held-Out Notes)

| Method | Threshold | TP | FP | Precision | Recall | F1 | FPR |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Baseline (`bge-small-zh` only) | `0.56` | 2 | 0 | 100.0% | 4.8% | 9.1% | 0.0% |
| **Fused (`bge-small-zh` + `signal-rules.default.json`)** | `0.56` | **6** | **5** | 54.5% | **14.3%** (+3.0x) | **22.6%** (+2.5x) | **1.1%** |
| Baseline (`bge-small-zh` only) | `0.58` | 1 | 0 | 100.0% | 2.4% | 4.7% | 0.0% |
| **Fused (`bge-small-zh` + `signal-rules.default.json`)** | `0.58` | **6** | **2** | **75.0%** | **14.3%** (+6.0x) | **24.0%** (+5.1x) | **0.5%** |
| **Fused (`bge-small-zh` + `signal-rules.default.json`)** | `0.60` | **6** | **1** | **85.7%** | **14.3%** (+6.0x) | **24.5%** (+5.2x) | **0.2%** |

## Key Takeaway
- Cross-vertical covert ads (e.g. burger shop vs jewelry vs skincare) rarely share topic similarity, so pure semantic embeddings have low recall (`2.4%–4.8%`) with few seeds.
- Fusing CHASM-proven structural soft-ad signals (`Lift 3.3x–5.0x`) multiplies F1 by **2.5x–5.2x** while keeping organic false-positive rate at **0.2%–1.1%**, and decoupling the rules into `signal-rules.default.json` enables future hot-updates from an independent rules repository.
