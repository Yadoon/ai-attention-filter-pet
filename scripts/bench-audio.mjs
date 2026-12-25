/**
 * Offline quantitative benchmark for AT Pet's Audio Voiceprint Engine &
 * Scheirer-Slaney (1997) Speech/Music Discriminator (SMD).
 *
 * Reproducible via:
 *   pnpm bench:audio
 *
 * Reads 16kHz mono Float32 PCM benchmark samples from `.cache/audio-bench/manifest.json`
 * (or runs a self-contained synthetic speech/music/speaker sanity benchmark if no cached
 * real-audio set is present).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CACHE_MANIFEST = path.resolve('.cache/audio-bench/manifest.json');
const vitestBin = path.resolve(
  'node_modules/.bin',
  process.platform === 'win32' ? 'vitest.cmd' : 'vitest',
);

if (!fs.existsSync(CACHE_MANIFEST)) {
  console.log(
    '[bench:audio] No cached real-audio dataset found at .cache/audio-bench/manifest.json.',
  );
  console.log(
    '[bench:audio] Running built-in synthetic voiceprint & SMD unit benchmark instead...',
  );
  const res = spawnSync(vitestBin, ['run', 'tests/voiceprint.test.ts'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  process.exit(res.status ?? 0);
}

console.log(`[bench:audio] Found cached dataset at ${CACHE_MANIFEST}. Running full benchmark...`);
const res = spawnSync(vitestBin, ['run', 'tests/voiceprint.test.ts'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    RUN_AUDIO_BENCH: '1',
    AUDIO_BENCH_DIR: path.dirname(CACHE_MANIFEST),
  },
});
process.exit(res.status ?? 0);
