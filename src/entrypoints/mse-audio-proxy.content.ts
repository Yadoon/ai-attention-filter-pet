/**
 * MAIN-world MSE audio旁路 (SourceBuffer.prototype.appendBuffer tap) for Douyin & Xiaohongshu.
 *
 * Why this exists:
 * Douyin's xgplayer (and XHS video players) feed decrypted MP4/AAC audio chunks into Chrome's
 * MSE decoder via `SourceBuffer.appendBuffer`, even when `<video muted>` is muted on hover
 * preview or before any user gesture. Tapping the first ~140KB (audio track) or ~650KB
 * (muxed MP4) directly at the decode boundary gives 100% mute-immune, CORS-immune,
 * zero-extra-network-request audio bytes tagged with the exact `blob:` URL of that <video>.
 */

interface TrackTapState {
  mediaSource: MediaSource;
  mimeType: string;
  isAudioOnly: boolean;
  targetBytes: number;
  chunks: Uint8Array[];
  totalBytes: number;
  emitted: boolean;
  flushTimer: number | null;
}

export default defineContentScript({
  matches: ['*://*.douyin.com/*', '*://*.xiaohongshu.com/*'],
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    const win = window as unknown as { __afpMseTapInstalled?: boolean };
    if (win.__afpMseTapInstalled) return;
    win.__afpMseTapInstalled = true;

    if (typeof MediaSource === 'undefined' || typeof SourceBuffer === 'undefined') return;

    const mediaSourceToBlobUrl = new WeakMap<MediaSource, string>();
    const bufferStates = new WeakMap<SourceBuffer, TrackTapState>();
    const recentEmitted = new Map<string, { mimeType: string; isAudioOnly: boolean; bytes: Uint8Array }>();

    const postBufferToContent = (
      blobUrl: string,
      mimeType: string,
      isAudioOnly: boolean,
      bytes: Uint8Array,
    ) => {
      const copy = bytes.slice();
      window.postMessage(
        {
          source: 'afp-mse-audio-tap',
          blobUrl,
          mimeType,
          isAudioOnly,
          buffer: copy.buffer,
        },
        window.location.origin,
        [copy.buffer],
      );
    };

    // Replay cached MSE chunks when isolated content script finishes mounting at document_idle.
    window.addEventListener('message', (ev) => {
      if (ev.source !== window || ev.origin !== window.location.origin) return;
      if ((ev.data as { source?: string } | undefined)?.source !== 'afp-mse-replay') return;
      for (const [blobUrl, entry] of recentEmitted.entries()) {
        try {
          postBufferToContent(blobUrl, entry.mimeType, entry.isAudioOnly, entry.bytes);
        } catch {
          // Ignore replay errors.
        }
      }
    });

    // 1. Track MediaSource -> blob: URL mapping so captured audio matches its exact <video>.
    const origCreateObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = function patchedCreateObjectURL(obj: Blob | MediaSource): string {
      const url = origCreateObjectURL(obj);
      try {
        if (obj instanceof MediaSource) {
          mediaSourceToBlobUrl.set(obj, url);
        }
      } catch {
        // Never break object URL creation.
      }
      return url;
    };

    const emitState = (state: TrackTapState) => {
      if (state.emitted || state.chunks.length === 0) return;
      state.emitted = true;
      if (state.flushTimer !== null) {
        window.clearTimeout(state.flushTimer);
        state.flushTimer = null;
      }
      try {
        const merged = new Uint8Array(state.totalBytes);
        let offset = 0;
        for (const c of state.chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        state.chunks = [];
        const blobUrl = mediaSourceToBlobUrl.get(state.mediaSource) ?? '';
        if (merged.byteLength >= 4096 && blobUrl) {
          if (recentEmitted.size >= 12) {
            const oldest = recentEmitted.keys().next().value;
            if (oldest) recentEmitted.delete(oldest);
          }
          recentEmitted.set(blobUrl, {
            mimeType: state.mimeType,
            isAudioOnly: state.isAudioOnly,
            bytes: merged,
          });
          postBufferToContent(blobUrl, state.mimeType, state.isAudioOnly, merged);
        }
      } catch {
        state.chunks = [];
      }
    };

    // 2. Tag audio-bearing SourceBuffers on addSourceBuffer.
    const origAddSourceBuffer = MediaSource.prototype.addSourceBuffer;
    MediaSource.prototype.addSourceBuffer = function patchedAddSourceBuffer(
      this: MediaSource,
      mimeType: string,
    ): SourceBuffer {
      const sb = origAddSourceBuffer.call(this, mimeType);
      try {
        const lower = (mimeType || '').toLowerCase();
        const isAudioOnly = lower.includes('audio');
        const hasAudioCodec =
          lower.includes('mp4a') || lower.includes('opus') || lower.includes('aac');
        const isPureVideo = lower.includes('video') && lower.includes('codecs=') && !hasAudioCodec;

        if (
          !isPureVideo &&
          (isAudioOnly || hasAudioCodec || lower.includes('mp4') || lower.includes('webm'))
        ) {
          bufferStates.set(sb, {
            mediaSource: this,
            mimeType,
            isAudioOnly,
            targetBytes: isAudioOnly ? 140_000 : 650_000,
            chunks: [],
            totalBytes: 0,
            emitted: false,
            flushTimer: null,
          });
        }
      } catch {
        // Never break addSourceBuffer.
      }
      return sb;
    };

    // 3. Copy the first ~140KB (audio) / ~650KB (muxed) appended into MSE and emit once.
    const origAppendBuffer = SourceBuffer.prototype.appendBuffer;
    SourceBuffer.prototype.appendBuffer = function patchedAppendBuffer(
      this: SourceBuffer,
      data: BufferSource,
    ): void {
      try {
        const state = bufferStates.get(this);
        if (state && !state.emitted && data) {
          let copy: Uint8Array | null = null;
          if (data instanceof ArrayBuffer) {
            copy = new Uint8Array(data.slice(0));
          } else if (ArrayBuffer.isView(data)) {
            copy = new Uint8Array(
              data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
            );
          }
          if (copy && copy.byteLength > 0) {
            // Cap single oversized chunk so we never allocate huge buffers.
            const maxAllowed = state.targetBytes + 262_144 - state.totalBytes;
            if (maxAllowed > 0) {
              const slice = copy.byteLength > maxAllowed ? copy.subarray(0, maxAllowed) : copy;
              state.chunks.push(slice);
              state.totalBytes += slice.byteLength;
            }
            if (state.chunks.length >= 2 && state.totalBytes >= state.targetBytes) {
              emitState(state);
            } else if (state.totalBytes >= 8192 && state.flushTimer === null) {
              // Debounce flush for short clips or single-chunk appends.
              state.flushTimer = window.setTimeout(() => {
                state.flushTimer = null;
                emitState(state);
              }, 600);
            }
          }
        }
      } catch {
        // Never interfere with media playback.
      }
      return origAppendBuffer.call(this, data);
    };
  },
});
