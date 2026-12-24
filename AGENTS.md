# AGENTS.md — AT Pet (AI Attention Filter Pet) Engineering & Design Guide

This document captures the architectural invariants, UI/UX boundaries, audio/voiceprint engineering decisions, and benchmark standards for AI agents working on this repository.

---

## 1. Core Architecture & Filtering Layers

- **L1 (0ms Deterministic Rules)** — `src/engine/l1-rules.ts`: Keyword, author block/allow, promoted/ad card cleanup.
- **L2 (Local Semantic Memory + Signal Fusion)** — `src/engine/l2-vector.ts`, `src/engine/signals.ts`, `src/engine/signal-rules.default.json`:
  - Runs `Xenova/bge-small-zh-v1.5` (q8 WASM) in Offscreen document (`src/entrypoints/offscreen/main.ts`) with offline N-gram fallback.
  - Declarative per-platform (`xiaohongshu` CHASM soft-ad rules) and cross-platform (`global` pseudo-causal / chicken-soup slop rhetoric rules with `comboBoost`) rules live in `src/engine/signal-rules.default.json`.
  - **Rule principle**: Target structural rhetoric skeletons (e.g. cheap causality, doom hype, absolute templates), never ban neutral topic keywords.
- **L3 (Audio Guard: BGM + AI TTS Voiceprint)** — `src/engine/audio-fingerprint.ts`, `src/engine/voiceprint.ts`, `src/engine/voiceprint-presets.default.json`:
  - **Speech/Music Discriminator (SMD)**: `analyzeSpeechVsMusic()` implements Scheirer & Slaney (1997, IEEE ICASSP) + Saunders (1996) features (4 Hz syllabic modulation energy, low-energy pause ratio, active-frame ZCR std). Always gate BGM fingerprint matching behind `!sample.style.isLikelySpeechOnly` so talking-head videos never false-positive in BGM space.
  - **AI Voiceprint Engine**: 64-dim speaker vector (mean/std/delta MFCC + soft semitone F0 histogram + spectral envelope) extracted over **2.2s sliding windows (1.1s hop)** with Top-2 consensus matching (`DEFAULT_VOICEPRINT_THRESHOLD = 0.875`). Short sliding windows are mandatory so alternating dual-speaker dialogues are not diluted.
  - **Built-in Presets**: `src/engine/voiceprint-presets.default.json` stores only irreversible 64-dim mathematical centroids (zero raw audio). Default severity is `'penalty'` (escalates to block when fused with `evaluateSlopRhetoricSignal`); users can toggle any preset to `'block' | 'penalty' | 'off'`.
  - **Bilibili Pre-Click Audio Transport**: Fetch DASH audio prefixes via content-script **CORS-simple streaming `GET`** (no `Range` header so Chrome skips `OPTIONS` preflight, while automatically sending `Referer: https://www.bilibili.com/` to avoid CDN `403`), cancel `ReadableStream` at 128 KB, trim truncated trailing `moof`/`mdat` boxes with `trimToValidMp4Boxes()`, and decode via `OfflineAudioContext`.
  - **Homepage Auto-Screening**: Prioritize visible viewport cards (`runAutoVoiceQueue`) at `1.1s` pacing with automatic `60s` cooldown on HTTP `412`/`429`. Once decoded, run **Audio L1 → BGM Fingerprint (gated by `!isLikelySpeechOnly`) → AI Voiceprint** on the same 128 KB buffer.
  - **Message Whitelist**: Any new runtime message forwarded to Offscreen MUST be registered in `validTypes` (and `MUTATING_TYPES` if it mutates state) in `src/entrypoints/background.ts`.

---

## 2. UI / UX Invariants

Read `.agents/skills/at-pet-art-direction/SKILL.md` before major UI/CSS changes. Key constraints:

1. **No System Emoji Clutter**: Do not decorate settings toggles, section titles, buttons, or chips with colorful system emojis (`🎙️`, `🌀`, `📦`, `🎵`, `🔖`). Keep clean warm-paper stationery typography.
2. **Unified Skin Tokens & Enum Hit Tags on Blocked Masks (`src/adapters/bilibili.ts`)**:
   - Do **not** maintain separate custom color palettes per filter layer (e.g. separate purple/amber themes). Always use `skin.uiTokens` (`maskBg`, `border`, `accentSoft`, `accent`, `surface`, `muted`, `text`).
   - Display a single clickable enum hit tag (`MaskHitKind`: `语义命中` / `听觉命中` / `规则命中` / `手动投喂`) below the original title preview; clicking it opens `openDecisionInspector` for full details. Do not duplicate tags above the headline.
3. **Floating Pet 3-Tab Boundary (`src/ui/floating-pet.ts`)**:
   - **小窝 (Home)**: Live stats + current-video quick capture + recent stashed items + topic cloud. No config checkboxes, no evolution gallery.
   - **记忆 (Memory)**: Memory health + AI voiceprint bank (explicit `联合 | 强拦 | 关` buttons per row) + BGM fingerprint bank + whitelist + L1 rules.
   - **设置 (Settings)**: Evolution gallery (`绒团鸮 1→6 图鉴`) + pet skins + all feature toggles grouped cleanly (`卡片净化`, `听觉与话术守卫`) + sliders + cloud sync & JSON backup.
4. **Card Audio Capture Button**: Keep a single capture button on feed cards and auto-route via `sample.style.isLikelySpeechOnly` (pure speech → AI voiceprint bank; music/beat → BGM bank).

---

## 3. Benchmark & Verification Standards

Every filtering algorithm or threshold change must be backed by reproducible benchmarks and documented under `docs/research/`:

| Command | Script | Research Log |
| :--- | :--- | :--- |
| `pnpm bench:memory` | `scripts/bench-memory.mjs` | `docs/research/memory-benchmark-log.md` |
| `pnpm bench:xhs-softad` | `scripts/bench-xhs-softad.mjs` | `docs/research/xhs-softad-benchmark-log.md` |
| `pnpm bench:audio` | `scripts/bench-audio.mjs` | `docs/research/audio-voiceprint-benchmark-log.md` |
| `pnpm bench:all` | Runs all benchmarks | — |

- Cached datasets belong in `.cache/` (git-ignored) and must never contain hardcoded personal user paths in committed code.
- Before finishing any change, always run:
  1. `tsc --noEmit`
  2. `vitest run`
  3. `wxt build`
