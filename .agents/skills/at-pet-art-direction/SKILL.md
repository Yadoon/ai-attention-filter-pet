---
name: at-pet-art-direction
description: >-
  Project-specific Art Direction, Creature Design, and UI Visual Standard for AT Pet.
  Activate whenever designing or generating desktop pet mascots, evolution branches,
  synecdoche icons, card masks, decision bills, or refactoring frontend UI/CSS in AT Pet.
---

# AT Pet Art Direction & Visual Pipeline Skill

> **Mission**: 保留人最宝贵的时间，去感受世界。  
> **Single Source of Truth**: Always read `docs/art/ART_BIBLE.md` before designing characters, generating images, or styling UI components.

## 1. Core Creative Philosophy & Mandatory Pre-Flight Rules

1. **Always Read `docs/art/ART_BIBLE.md` First** before proposing visual changes, writing CSS/SVG, or invoking `image-generator`.
2. **Primary Aesthetic School — Ecological Synesthesia（生态通感派：宝可梦 / 洛克王国 / 吉卜力脉络）**:
   - **Ground in Reality**: Draw from real-world flora/fauna biology & instincts (e.g., owl silent feathers & 180° head-turn, capybara calm temperament, Malayan tapir coat band) fused with real human everyday/desk life (hourglass, bookmark, fountain pen, sticky notes).
   - **Apply Synesthesia & Synecdoche（通感与借代）**: Translate invisible digital sensations (saved time, acoustic noise, focus, memory) into tangible biological anatomy, micro-behaviors, and an iconic shorthand motif (just like yellow lightning → Pikachu, red flame → Charizard).
   - **Extensible Schools**: Default to `School 01: Ecological Synesthesia` for core IP; other creative schools may be added later by explicitly tagging `School` in a character's `spec.md`.
3. **Organ-Replacement Over Pasting (Anti-Parasitic Rule)**:
   - Strictly **≤ 2 core visual elements** per creature (1 biological species + 1 organically integrated trait/object).
   - **NEVER** stick standalone flowers, clocks, glasses, or props onto a mammal's smooth back or face (triggers parasitic uncanny valley).
   - Fuse traits into **anatomical structures**: ear tufts, facial disc patterns, neck ruff fur, wing feather edges, tail shape, or an external cradle/perch companion.
3. **Two-Stage Quota-Saving Image Workflow**:
   - **Stage 1 (Structure Lock)**: Write/update `spec.md` text structure first; never burn image quota on unvalidated ideas.
   - **Stage 2 (1-Shot Multi-Panel Sheet)**: Generate ONE single 3-in-1 concept sketch sheet (`A / B / C`) for comparison before rendering any standalone final sprite.
   - **Stage 3 (Production Final)**: Only render standalone production sprites after user locks a variant. Always request a pure flat `#FFFFFF` background, zero floor shadows, zero detached particles, and a clean closed outer outline for transparent PNG cutout.
4. **De-AI-ify Frontend UI**:
   - **AVOID**: Generic dark-navy `#0f172a` + neon-cyan `#38bdf8` glowing cyber-dashboards, heavy black glassmorphism blocks, and cluttering every label with multicolor system emojis.
   - **PREFER**: Warm desk-journal / illustrated field-guide aesthetic (warm parchment light theme + deep espresso/ink-green dark theme), crisp 1px tactile borders, unified 1.5px stroke linear SVG icons, and the active mascot's **synecdoche motif** (e.g., hourglass feather mark / lotus petal / leaf ear-cup).
   - Keep the main drawer clean and companion-first; tuck advanced sliders/debug tools into secondary sections or tabs.

## 2. Directory & Lifecycle Standard (`docs/art/`)

Every art asset and document MUST follow this exact layout:

```text
docs/art/
├── ART_BIBLE.md                     # 1-page global art, UI, and asset delivery standard
└── characters/
    ├── <series-name>/               # Active IP line (e.g. owl-line/)
    │   ├── spec.md                  # Character sheet with explicit status tag
    │   ├── refs/                    # Concept sheets & explorations
    │   └── finals/                  # Locked production views & 48/96/256px checks
    └── archive/                     # Explored alternate concepts (kept clean & out of main line)
```

- Every `spec.md` MUST carry one lifecycle status tag at the top:
  - `Explore` (探索中) → `Draft` (结构草案) → `Locked` (美术定稿) → `Shipped` (已实装至 `public/pets/`)

## 3. Extension Delivery Contract

Before shipping any mascot sprite into `public/pets/` and `src/ui/pet-skins.ts`:
- **48px Check (Floating Idle)**: Must remain instantly readable by silhouette, eyes, and facial disc color blocks alone (never rely on tiny textures).
- **96px Check (Interactive)**: Support independent head/body layering (`head.png` + `body.png` + optional `eyes_happy.png`) so CSS `transform` drives cursor-tracking, drag lag, head-tilt, and eat/spit/listening/disgusted moods without heavy skeletal engines.
- **Light/Dark Page Contrast**: Ensure outer outlines retain a subtle warm dark-brown/indigo contour so pastel or white fur never blends into pure white web pages (e.g., Bilibili light mode).
- **Pure Visual Audio Moods**: Keep `listening` and `disgusted` audio reactions strictly visual (no text toasts/bubbles); keep the `eat` pop-bubble for eating/skipping actions.
