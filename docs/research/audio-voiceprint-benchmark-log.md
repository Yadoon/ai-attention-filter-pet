# Audio Voiceprint & Speech/Music Discrimination Benchmark Log

- **Scope**:
  1. **Speech/Music Discrimination (SMD)**: `analyzeSpeechVsMusic()` in [src/engine/voiceprint.ts](../../src/engine/voiceprint.ts) (Scheirer & Slaney 1997 IEEE ICASSP + Saunders 1996: 4 Hz syllabic modulation energy, low-energy pause ratio, active-frame ZCR std)
  2. **AI TTS / Narrator Voiceprint Matching**: `extractVoiceprintWindows()` + `matchVoiceprintWindows()` in [src/engine/voiceprint.ts](../../src/engine/voiceprint.ts) against the 9 built-in calibrated presets in [src/engine/voiceprint-presets.default.json](../../src/engine/voiceprint-presets.default.json)
- **Script**: [scripts/bench-audio.mjs](../../scripts/bench-audio.mjs) (reproducible via `pnpm bench:audio`, reads cached 16kHz PCM benchmark samples from `.cache/audio-bench/`)
- **Evaluation Set**: `28` real Chinese audio clips (`16kHz mono PCM`, 10–20s each):
  - `5` enrolled Edge-TTS voices speaking **100% unseen text** (positive cross-text recall)
  - `5` unenrolled Chinese Edge-TTS voices (same-engine impostor generalization check)
  - `12` real human Bilibili creators (interviews, talks, vlogs, coding commentary — **Real-Human FPR check**)
  - `6` real Bilibili instrumental / EDM / Chillstep music tracks (**Music FPR & SMD negative check**)

---

## 1. Speech vs. Music Discrimination (SMD) Results

Pure `analyzeSpeechVsMusic()` (zero ML model, `< 2ms` per clip):

| Category | Count | Correct | Accuracy | Notes |
| :--- | :---: | :---: | :---: | :--- |
| Pure TTS Speech (`tts_*`) | 10 | **10** | **100.0%** | `speechScore = 0.757 – 1.000` |
| Real Human Speech (`real_human_speech`) | 12 | **10** | **83.3%** | The 2 misses have 10s TV/promo instrumental intros |
| Pure Instrumental / EDM (`real_music`) | 6 | **4** (6 w/ beat gate) | **66.7% → 100.0%** | The 2 misses are 125 BPM heavy EDM, cleanly caught by `bassBeatScore < 0.38` |
| **Overall (SMD + Beat Gate)** | **28** | **26** | **92.9%** | Prevents BGM-free talking-head videos from false-matching CLAP/DSP BGM bank |

---

## 2. Voiceprint Recall vs. False-Positive Rate (Threshold Sweep)

Tested against all `9` built-in AI voiceprint presets (`DEFAULT_VOICEPRINT_THRESHOLD = 0.875`):

| Threshold | Enrolled Cross-Text Recall | Real-Human UP FPR | Pure Music FPR | Unenrolled Same-Engine TTS Generalization |
| :---: | :---: | :---: | :---: | :---: |
| `0.840` | 5/5 (100.0%) | 1/12 (8.3%) | 0/6 (0.0%) | 5/5 (100%) |
| `0.860` | 5/5 (100.0%) | **0/12 (0.0%)** | **0/6 (0.0%)** | 4/5 (80%) |
| **`0.875` (Production)** | **5/5 (100.0%)** | **0/12 (0.0%)** | **0/6 (0.0%)** | **3–4/5** |
| `0.880` | 5/5 (100.0%) | 0/12 (0.0%) | 0/6 (0.0%) | 3/5 (60%) |
| `0.900` | 4/5 (80.0%) | 0/12 (0.0%) | 0/6 (0.0%) | 1/5 (20%) |
| `0.920` | 3/5 (60.0%) | 0/12 (0.0%) | 0/6 (0.0%) | 1/5 (20%) |

### End-to-End Real Bilibili Verification (`咔哒阿柠` Search Page, Pre-Click Auto-Screen)
- `BV1vxUrzjE3V` (*AI训练数据从哪来？揭秘切书真相*): `0.9769` (`12/12` windows) → Auto-masked
- `BV1YpUxzPEKi` (*为什么AI老限额，又疯狂送重置？*): `0.9765` (`12/12` windows) → Auto-masked
- `BV13oUhzLEbF` (*为啥AI模型的上下文都是1M？*): `0.9594` (`11/12` windows) → Auto-masked
- `BV1TQCxz1E2r` (*AI的思考强度，真的是越高越好吗？*): `0.9679` (`9/12` windows) → Auto-masked
- `BV1L6ywzfEUe` (*简单工作切便宜AI反而更贵？到底…*): `0.9648` (`11/12` windows) → Auto-masked
- `BV1Dk1LzZEwS` (dual-speaker alternating male/female dialogue): `0.9552` (`15/20` windows) → Auto-masked

---

## 3. Key Engineering Takeaways
1. **2.2s Sliding-Window Top-2 Consensus** is essential for dual-speaker alternating dialogues (where global pooling dilutes male + female voices).
2. **Real-Human Safety Margin**: Real Chinese human speakers score `0.61–0.86` (max `0.860`), while enrolled AI narrators score `0.896–0.977` even on unseen text. Setting `DEFAULT_VOICEPRINT_THRESHOLD = 0.875` achieves **100% Recall @ 0% Real-Human FPR**.
3. **Speech/Music Gating**: Gating BGM fingerprint matching behind `!sample.style.isLikelySpeechOnly` (powered by Scheirer-Slaney 4 Hz modulation + pause ratio + ZCR std) eliminates talking-head CLAP/DSP cross-talk false positives and powers single-button auto-routing (Voiceprint vs. BGM).
4. **Bilibili Pre-Click Audio Transport**: Content-script CORS-simple streaming `GET` (no `Range` header → skips `OPTIONS` 404, keeps `Referer: https://www.bilibili.com/` → avoids CDN `403`) + `reader.cancel()` at 128 KB + `trimToValidMp4Boxes()` + `OfflineAudioContext` achieves 100% reliable pre-click decoding.
