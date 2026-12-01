import { fetchSponsorSegments } from '@/engine/sponsorblock';
import {
  MAX_BGM_CHUNKS,
  MAX_VECTOR_CHUNKS,
  SYNC_BGM_CHUNK_PREFIX,
  SYNC_CHUNK_PREFIX,
  SYNC_META_KEY,
  getAllSyncKeys,
  packSyncSnapshot,
  unpackSyncSnapshot,
  type SyncSnapshot,
} from '@/storage/sync-codec';
import type {
  ExtensionMessage,
  SponsorSegmentsResponse,
  SyncNowResponse,
} from '@/types/messages';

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
  remoteVectors: number;
}> {
  if (!browser.storage?.sync) return { pulledVectors: 0, pulledBgm: 0, remoteVectors: 0 };
  try {
    const raw = (await browser.storage.sync.get(getAllSyncKeys())) as Record<string, unknown>;
    const snapshot = unpackSyncSnapshot(raw);
    if (!snapshot) return { pulledVectors: 0, pulledBgm: 0, remoteVectors: 0 };
    const res = await sendToOffscreen<
      { ok?: boolean; pulledVectors?: number; pulledBgm?: number } | undefined
    >({
      type: 'APPLY_SYNC_SNAPSHOT',
      snapshot,
    });
    return {
      pulledVectors: res?.pulledVectors ?? 0,
      pulledBgm: res?.pulledBgm ?? 0,
      remoteVectors: snapshot.vectors.length,
    };
  } catch (err) {
    console.warn('[AFP] Failed to pull from chrome.storage.sync:', err);
    return { pulledVectors: 0, pulledBgm: 0, remoteVectors: 0 };
  }
}

async function pushToChromeSync(
  options: { pullBeforePush?: boolean } = {},
): Promise<{ syncedVectors: number; syncedBgm: number }> {
  if (!browser.storage?.sync) return { syncedVectors: 0, syncedBgm: 0 };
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
    if (!res?.ok || !res.snapshot) return { syncedVectors: 0, syncedBgm: 0 };

    const { items, chunkCount, bgmChunkCount } = packSyncSnapshot(res.snapshot);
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
    if (staleKeys.length > 0) {
      await browser.storage.sync.remove(staleKeys);
    }
    return {
      syncedVectors: res.snapshot.vectors.length,
      syncedBgm: res.snapshot.bgmFingerprints?.length ?? 0,
    };
  } catch (err) {
    console.warn('[AFP] Failed to push to chrome.storage.sync:', err);
    return { syncedVectors: 0, syncedBgm: 0 };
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

export default defineBackground(() => {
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

    if (message?.type === 'SYNC_NOW') {
      const direction = message.direction ?? 'both';
      (async () => {
        try {
          const { pulledVectors, pulledBgm, remoteVectors } = await pullFromChromeSync();
          if (direction === 'pull') {
            const res: SyncNowResponse = {
              ok: true,
              direction: 'pull',
              syncedVectors: remoteVectors,
              pulledVectors,
              remoteVectors,
              pulledBgm,
            };
            sendResponse(res);
            return;
          }
          const { syncedVectors, syncedBgm } = await pushToChromeSync({ pullBeforePush: false });
          const res: SyncNowResponse = {
            ok: true,
            direction: 'both',
            syncedVectors,
            pulledVectors,
            remoteVectors,
            syncedBgm,
            pulledBgm,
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
      'PURGE_RETIRED_VECTORS',
      'RESTORE_VECTOR_WEIGHT',
      'EXPORT_DATA',
      'IMPORT_DATA',
      'ADD_BGM_FINGERPRINT',
      'REMOVE_BGM_FINGERPRINT',
      'MATCH_BGM_FINGERPRINT',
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
