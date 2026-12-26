import { fetchSponsorSegments } from '@/engine/sponsorblock';
import {
  GITHUB_RELEASES_API,
  MANUAL_CHECK_INTERVAL_MS,
  UPDATE_NOTICE_STORAGE_KEY,
  buildReleaseUrl,
  compareSemver,
  normalizeVersion,
  selectActiveUpdateBanner,
  type UpdateNoticeState,
} from '@/engine/update-notice';
import {
  MAX_BGM_CHUNKS,
  MAX_VECTOR_CHUNKS,
  MAX_VP_CHUNKS,
  SYNC_BGM_CHUNK_PREFIX,
  SYNC_CHUNK_PREFIX,
  SYNC_META_KEY,
  SYNC_VP_CHUNK_PREFIX,
  getAllSyncKeys,
  packSyncSnapshot,
  unpackSyncSnapshot,
  type SyncSnapshot,
} from '@/storage/sync-codec';
import type {
  ExtensionMessage,
  FetchMediaRangeResponse,
  SponsorSegmentsResponse,
  SyncNowResponse,
  UpdateNoticeResponse,
} from '@/types/messages';

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

const MEDIA_HOST_SUFFIXES = [
  'bilibili.com',
  'hdslb.com',
  'bilivideo.com',
  'bilivideo.cn',
  'bilivideo.net',
  'akamaized.net',
  'szbdyd.com',
  'xiaohongshu.com',
  'xhscdn.com',
  'douyin.com',
  'douyinvod.com',
  'zjcdn.com',
  'snssdk.com',
  'byteimg.com',
  'ibytedtos.com',
];

async function fetchMediaRangeAsBase64(
  url: string,
  maxBytes = 983_040,
): Promise<FetchMediaRangeResponse> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'unsupported-protocol' };
    }
    // Only relay requests to the media CDNs declared in host_permissions; never act as an
    // open credentialed fetch proxy for arbitrary URLs.
    const host = parsed.hostname.toLowerCase();
    if (!MEDIA_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))) {
      return { ok: false, error: 'host-not-allowed' };
    }
    const capped = Math.max(65_536, Math.min(2_097_152, Math.floor(maxBytes)));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(url, {
        headers: { Range: `bytes=0-${capped - 1}` },
        credentials: 'omit',
        signal: controller.signal,
      });
      if (!res.ok && res.status !== 206) {
        return { ok: false, error: `http-${res.status}` };
      }
      const contentType = res.headers.get('content-type') ?? '';
      let merged: Uint8Array;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (total < capped) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const remaining = capped - total;
          const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
          chunks.push(slice);
          total += slice.byteLength;
          if (total >= capped) {
            await reader.cancel().catch(() => {});
            break;
          }
        }
        merged = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
      } else {
        const buf = await res.arrayBuffer();
        merged = new Uint8Array(buf.byteLength > capped ? buf.slice(0, capped) : buf);
      }
      if (merged.byteLength < 1024) {
        return { ok: false, error: 'too-small' };
      }
      return {
        ok: true,
        base64: uint8ToBase64(merged),
        contentType,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'fetch-failed',
    };
  }
}

const OFFSCREEN_URL = '/offscreen.html';
let creatingOffscreen: Promise<void> | null = null;
let syncPushTimer: ReturnType<typeof setTimeout> | null = null;
let lastPushedAt = 0;

const MUTATING_TYPES = new Set([
  'FEED_ITEM',
  'SPIT_ITEM',
  'UNDO_FEED',
  'UPDATE_CONFIG',
  'ADD_RULE',
  'REMOVE_RULE',
  'REMOVE_VECTOR',
  'PURGE_RETIRED_VECTORS',
  'RESTORE_VECTOR_WEIGHT',
  'ADD_BGM_FINGERPRINT',
  'REMOVE_BGM_FINGERPRINT',
  'SET_BGM_SEVERITY',
  'ADD_VOICEPRINT',
  'REMOVE_VOICEPRINT',
  'SET_VOICEPRINT_SEVERITY',
  'CONVERT_AUDIO_SAMPLE',
  'IMPORT_DATA',
]);

async function ensureOffscreenDocument(): Promise<void> {
  if (!browser.offscreen) return;

  const contexts = await browser.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [browser.runtime.getURL(OFFSCREEN_URL)],
  });
  if (contexts.length > 0) return;

  if (!creatingOffscreen) {
    creatingOffscreen = browser.offscreen
      .createDocument({
        url: OFFSCREEN_URL,
        reasons: ['WORKERS'],
        justification: 'Run local ONNX/WebGPU embedding inference and IndexedDB vector search.',
      })
      .finally(() => {
        creatingOffscreen = null;
      });
  }
  await creatingOffscreen;
}

async function sendToOffscreen<T = unknown>(
  message: Record<string, unknown>,
  maxAttempts = 5,
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await ensureOffscreenDocument();
    try {
      return (await browser.runtime.sendMessage({
        ...message,
        target: 'offscreen',
      })) as T;
    } catch (err) {
      lastErr = err;
      // Newly created offscreen document may still be parsing its 960KB module bundle
      // before registering runtime.onMessage; back off briefly and retry.
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
      }
    }
  }
  throw lastErr;
}

async function pullFromChromeSync(): Promise<{
  pulledVectors: number;
  pulledBgm: number;
  pulledVoiceprints: number;
  remoteVectors: number;
}> {
  if (!browser.storage?.sync) {
    return { pulledVectors: 0, pulledBgm: 0, pulledVoiceprints: 0, remoteVectors: 0 };
  }
  try {
    const raw = (await browser.storage.sync.get(getAllSyncKeys())) as Record<string, unknown>;
    const snapshot = unpackSyncSnapshot(raw);
    if (!snapshot) {
      return { pulledVectors: 0, pulledBgm: 0, pulledVoiceprints: 0, remoteVectors: 0 };
    }
    const res = await sendToOffscreen<
      | {
          ok?: boolean;
          pulledVectors?: number;
          pulledBgm?: number;
          pulledVoiceprints?: number;
        }
      | undefined
    >({
      type: 'APPLY_SYNC_SNAPSHOT',
      snapshot,
    });
    return {
      pulledVectors: res?.pulledVectors ?? 0,
      pulledBgm: res?.pulledBgm ?? 0,
      pulledVoiceprints: res?.pulledVoiceprints ?? 0,
      remoteVectors: snapshot.vectors.length,
    };
  } catch (err) {
    console.warn('[AFP] Failed to pull from chrome.storage.sync:', err);
    return { pulledVectors: 0, pulledBgm: 0, pulledVoiceprints: 0, remoteVectors: 0 };
  }
}

async function pushToChromeSync(
  options: { pullBeforePush?: boolean } = {},
): Promise<{ syncedVectors: number; syncedBgm: number; syncedVoiceprints: number }> {
  if (!browser.storage?.sync) {
    return { syncedVectors: 0, syncedBgm: 0, syncedVoiceprints: 0 };
  }
  try {
    // Always merge remote changes before pushing so a fresh/stale device never
    // overwrites another device's cloud snapshot.
    if (options.pullBeforePush !== false) {
      await pullFromChromeSync();
    }
    const res = await sendToOffscreen<
      { ok?: boolean; snapshot?: SyncSnapshot } | undefined
    >({
      type: 'GET_SYNC_SNAPSHOT',
    });
    if (!res?.ok || !res.snapshot) {
      return { syncedVectors: 0, syncedBgm: 0, syncedVoiceprints: 0 };
    }

    const { items, chunkCount, bgmChunkCount, vpChunkCount } = packSyncSnapshot(res.snapshot);
    lastPushedAt = res.snapshot.updatedAt;
    await browser.storage.sync.set(items);

    // Clean up any stale chunks from previous larger snapshots.
    const staleKeys: string[] = [];
    for (let i = chunkCount; i < MAX_VECTOR_CHUNKS; i++) {
      staleKeys.push(`${SYNC_CHUNK_PREFIX}${i}`);
    }
    for (let i = bgmChunkCount; i < MAX_BGM_CHUNKS; i++) {
      staleKeys.push(`${SYNC_BGM_CHUNK_PREFIX}${i}`);
    }
    for (let i = vpChunkCount; i < MAX_VP_CHUNKS; i++) {
      staleKeys.push(`${SYNC_VP_CHUNK_PREFIX}${i}`);
    }
    if (staleKeys.length > 0) {
      await browser.storage.sync.remove(staleKeys);
    }
    return {
      syncedVectors: res.snapshot.vectors.length,
      syncedBgm: res.snapshot.bgmFingerprints?.length ?? 0,
      syncedVoiceprints: res.snapshot.voiceprints?.length ?? 0,
    };
  } catch (err) {
    console.warn('[AFP] Failed to push to chrome.storage.sync:', err);
    return { syncedVectors: 0, syncedBgm: 0, syncedVoiceprints: 0 };
  }
}

function schedulePushToSync(delayMs = 3000): void {
  if (syncPushTimer !== null) {
    clearTimeout(syncPushTimer);
  }
  syncPushTimer = setTimeout(() => {
    syncPushTimer = null;
    void pushToChromeSync();
  }, delayMs);
}

function getExtensionManifestMeta(): { currentVersion: string; isStoreInstall: boolean } {
  const manifest = browser.runtime.getManifest() as { version?: string; update_url?: string };
  return {
    currentVersion: normalizeVersion(manifest.version ?? '0.0.0') || '0.0.0',
    isStoreInstall: Boolean(manifest.update_url),
  };
}

async function readUpdateNoticeState(): Promise<UpdateNoticeState> {
  if (!browser.storage?.local) return {};
  try {
    const raw = (await browser.storage.local.get(UPDATE_NOTICE_STORAGE_KEY)) as Record<
      string,
      unknown
    >;
    const val = raw[UPDATE_NOTICE_STORAGE_KEY];
    return val && typeof val === 'object' ? (val as UpdateNoticeState) : {};
  } catch {
    return {};
  }
}

async function writeUpdateNoticeState(state: UpdateNoticeState): Promise<void> {
  if (!browser.storage?.local) return;
  try {
    await browser.storage.local.set({ [UPDATE_NOTICE_STORAGE_KEY]: state });
  } catch {
    // Non-critical UI notice state; fail silently.
  }
}

let checkingManualUpdate = false;

async function checkManualUpdateIfNeeded(): Promise<void> {
  const { currentVersion, isStoreInstall } = getExtensionManifestMeta();
  // Store installs receive silent automatic updates from Chrome/Edge; no need to poll GitHub.
  if (isStoreInstall || checkingManualUpdate) return;

  const state = await readUpdateNoticeState();
  const now = Date.now();
  if (state.lastCheckAt && now - state.lastCheckAt < MANUAL_CHECK_INTERVAL_MS) {
    return;
  }

  checkingManualUpdate = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(GITHUB_RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json' },
      credentials: 'omit',
      signal: controller.signal,
    });
    if (!res.ok) return;
    const data = (await res.json()) as { tag_name?: string; html_url?: string };
    const latestVersion = normalizeVersion(data.tag_name ?? '');
    if (!latestVersion) return;

    const nextState: UpdateNoticeState = {
      ...state,
      lastCheckAt: now,
    };
    if (compareSemver(latestVersion, currentVersion) > 0) {
      nextState.availableUpdate = {
        latestVersion,
        releaseUrl:
          typeof data.html_url === 'string' && data.html_url.startsWith('https://')
            ? data.html_url
            : buildReleaseUrl(latestVersion),
        checkedAt: now,
        dismissedVersion: state.availableUpdate?.dismissedVersion,
      };
    } else {
      delete nextState.availableUpdate;
    }
    await writeUpdateNoticeState(nextState);
  } catch {
    // Offline or GitHub rate-limited — fail silently and try again later.
  } finally {
    clearTimeout(timer);
    checkingManualUpdate = false;
  }
}

export default defineBackground(() => {
  browser.runtime.onInstalled?.addListener((details) => {
    if (details.reason !== 'update') return;
    const { currentVersion } = getExtensionManifestMeta();
    const fromVersion = normalizeVersion(details.previousVersion ?? '');
    if (!fromVersion || fromVersion === currentVersion) return;

    void (async () => {
      const state = await readUpdateNoticeState();
      const nextState: UpdateNoticeState = {
        ...state,
        justUpdated: {
          fromVersion,
          toVersion: currentVersion,
          updatedAt: Date.now(),
          dismissed: false,
        },
      };
      if (
        nextState.availableUpdate &&
        compareSemver(nextState.availableUpdate.latestVersion, currentVersion) <= 0
      ) {
        delete nextState.availableUpdate;
      }
      await writeUpdateNoticeState(nextState);
    })();
  });

  void checkManualUpdateIfNeeded();

  void ensureOffscreenDocument()
    .then(() => pullFromChromeSync())
    .catch(() => {
      // Will retry lazily on first message.
    });

  // Listen for remote sync updates arriving from another Chrome device.
  browser.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== 'sync' || !(SYNC_META_KEY in changes)) return;
    const nextMeta = changes[SYNC_META_KEY]?.newValue as { updatedAt?: number } | undefined;
    if (nextMeta?.updatedAt && nextMeta.updatedAt === lastPushedAt) {
      return; // Ignore echo from our own write.
    }
    void pullFromChromeSync();
  });

  browser.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    const message = rawMessage as (ExtensionMessage & { target?: string }) | undefined;
    // Avoid infinite loop for messages already targeted at the offscreen document.
    if (message?.target === 'offscreen') return false;

    if (message?.type === 'GET_SPONSOR_SEGMENTS') {
      (async () => {
        const segments = await fetchSponsorSegments(message.bvid);
        const res: SponsorSegmentsResponse = { ok: true, segments };
        sendResponse(res);
      })();
      return true;
    }

    if (message?.type === 'FETCH_MEDIA_RANGE') {
      (async () => {
        const res = await fetchMediaRangeAsBase64(message.url, message.maxBytes);
        sendResponse(res);
      })();
      return true;
    }

    if (message?.type === 'GET_UPDATE_NOTICE') {
      (async () => {
        void checkManualUpdateIfNeeded();
        const { currentVersion, isStoreInstall } = getExtensionManifestMeta();
        const state = await readUpdateNoticeState();
        const res: UpdateNoticeResponse = {
          ok: true,
          currentVersion,
          isStoreInstall,
          banner: selectActiveUpdateBanner(state, currentVersion),
        };
        sendResponse(res);
      })();
      return true;
    }

    if (message?.type === 'DISMISS_UPDATE_NOTICE') {
      (async () => {
        const state = await readUpdateNoticeState();
        if (message.kind === 'just_updated' && state.justUpdated) {
          state.justUpdated = { ...state.justUpdated, dismissed: true };
        } else if (message.kind === 'update_available' && state.availableUpdate) {
          state.availableUpdate = {
            ...state.availableUpdate,
            dismissedVersion: normalizeVersion(message.version),
          };
        }
        await writeUpdateNoticeState(state);
        sendResponse({ ok: true });
      })();
      return true;
    }

    if (message?.type === 'SYNC_NOW') {
      const direction = message.direction ?? 'both';
      (async () => {
        try {
          const { pulledVectors, pulledBgm, pulledVoiceprints, remoteVectors } =
            await pullFromChromeSync();
          if (direction === 'pull') {
            const res: SyncNowResponse = {
              ok: true,
              direction: 'pull',
              syncedVectors: remoteVectors,
              pulledVectors,
              remoteVectors,
              pulledBgm,
              pulledVoiceprints,
            };
            sendResponse(res);
            return;
          }
          const { syncedVectors, syncedBgm, syncedVoiceprints } = await pushToChromeSync({
            pullBeforePush: false,
          });
          const res: SyncNowResponse = {
            ok: true,
            direction: 'both',
            syncedVectors,
            pulledVectors,
            remoteVectors,
            syncedBgm,
            pulledBgm,
            syncedVoiceprints,
            pulledVoiceprints,
          };
          sendResponse(res);
        } catch (err) {
          const res: SyncNowResponse = {
            ok: false,
            direction,
            syncedVectors: 0,
            pulledVectors: 0,
            syncedBgm: 0,
            pulledBgm: 0,
            syncedVoiceprints: 0,
            pulledVoiceprints: 0,
            error: err instanceof Error ? err.message : '云同步失败',
          };
          sendResponse(res);
        }
      })();
      return true;
    }

    const validTypes = new Set([
      'EVALUATE_BATCH',
      'FEED_ITEM',
      'SPIT_ITEM',
      'UNDO_FEED',
      'GET_STATUS',
      'RETRY_MODEL_LOAD',
      'UPDATE_CONFIG',
      'ADD_RULE',
      'REMOVE_RULE',
      'REMOVE_VECTOR',
      'LIST_NEGATIVE_VECTORS',
      'PURGE_RETIRED_VECTORS',
      'RESTORE_VECTOR_WEIGHT',
      'EXPORT_DATA',
      'IMPORT_DATA',
      'ADD_BGM_FINGERPRINT',
      'REMOVE_BGM_FINGERPRINT',
      'SET_BGM_SEVERITY',
      'MATCH_BGM_FINGERPRINT',
      'ADD_VOICEPRINT',
      'REMOVE_VOICEPRINT',
      'SET_VOICEPRINT_SEVERITY',
      'MATCH_VOICEPRINT',
      'CONVERT_AUDIO_SAMPLE',
    ]);
    if (!message || !validTypes.has(message.type)) return false;

    (async () => {
      try {
        const result = await sendToOffscreen(message as unknown as Record<string, unknown>);
        if (MUTATING_TYPES.has(message.type)) {
          schedulePushToSync();
        }
        sendResponse(result);
      } catch {
        if (message.type === 'EVALUATE_BATCH') {
          sendResponse({
            decisions: message.items.map((item) => ({
              item_id: item.item_id,
              blocked: false,
              layer: 'FAIL_OPEN',
              score: 0,
              reason: 'Offscreen 未就绪，降级放行',
            })),
            degraded: true,
          });
        } else {
          sendResponse({ ok: false });
        }
      }
    })();

    return true;
  });
});
