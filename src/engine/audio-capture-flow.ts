import {
  formatAudioSaveFailureMessage,
  saveAudioCaptureSafely,
  type AudioSaveResponse,
} from '@/engine/audio-capture-save';
import type { ExtensionMessage } from '@/types/messages';

export interface AudioFlowExtraAction {
  label: string;
  tone?: 'danger' | 'neutral';
  onClick: () => void;
}

export interface AudioFlowHost {
  sendMessage: <T = AudioSaveResponse>(msg: ExtensionMessage) => Promise<T>;
  triggerDisgust: () => void;
  setDiagnostic?: (message: string, isAlert: boolean) => void;
  refreshStatus: () => void;
  showUndoToast: (
    message: string,
    onUndo: () => void,
    extraAction?: AudioFlowExtraAction,
  ) => void;
}

export interface SmartAudioCaptureInput {
  label: string;
  vpLabel: string;
  sourceItemId?: string;
  isLikelySpeechOnly: boolean;
  fingerprint: ArrayLike<number>;
  pcmInt16?: number[];
  vpCentroid: ArrayLike<number> | null;
  bgmSuccessMessage?: string;
  bgmDiagnosticMessage?: string;
  convertButtonTone?: 'danger' | 'neutral';
}

export interface AudioCaptureActionResult {
  ok: boolean;
  id?: string;
  kind?: 'bgm' | 'voiceprint';
  message: string;
}

/**
 * Shared smart-routing audio save flow used by Bilibili, Douyin, and Xiaohongshu
 * card / player quick capture buttons.
 *
 * Guarantees:
 * - Never triggers disgust, undo toast, or `{ ok: true }` unless storage returns `{ ok: true, id }`.
 * - Wires Undo (`REMOVE_*`) and atomic conversion (`CONVERT_AUDIO_SAMPLE`) with failure diagnostics.
 */
export async function commitSmartAudioCapture(
  host: AudioFlowHost,
  input: SmartAudioCaptureInput,
): Promise<AudioCaptureActionResult> {
  const {
    label,
    vpLabel,
    sourceItemId,
    isLikelySpeechOnly,
    fingerprint,
    pcmInt16,
    vpCentroid,
    convertButtonTone,
  } = input;

  if (isLikelySpeechOnly && vpCentroid) {
    const savedVp = await saveAudioCaptureSafely(() =>
      host.sendMessage<AudioSaveResponse>({
        type: 'ADD_VOICEPRINT',
        label: vpLabel,
        severity: 'block',
        embedding: Array.from(vpCentroid),
        sourceItemId,
      }),
    );
    if (!savedVp.ok) {
      const failMsg = formatAudioSaveFailureMessage('voiceprint', vpLabel);
      host.setDiagnostic?.(failMsg, false);
      host.refreshStatus();
      return { ok: false, kind: 'voiceprint', message: failMsg };
    }

    const addedVpId = savedVp.id;
    host.triggerDisgust();
    host.setDiagnostic?.(`识别为人声口播，已收录「${vpLabel}」到 AI 音色库`, true);
    host.showUndoToast(
      `识别为人声，已收入 AI 音色库「${vpLabel}」`,
      () => {
        void host
          .sendMessage({ type: 'REMOVE_VOICEPRINT', id: addedVpId })
          .finally(() => host.refreshStatus());
      },
      {
        label: '改存为配乐',
        tone: convertButtonTone,
        onClick: () => {
          void (async () => {
            const switched = await saveAudioCaptureSafely(() =>
              host.sendMessage<AudioSaveResponse>({
                type: 'CONVERT_AUDIO_SAMPLE',
                direction: 'voiceprint_to_bgm',
                sourceId: addedVpId,
                label,
                severity: 'block',
                embedding: Array.from(fingerprint),
                pcmInt16,
                sourceItemId,
              }),
            );
            host.refreshStatus();
            if (!switched.ok) {
              host.setDiagnostic?.('改存失败，原 AI 音色记录已保留', true);
              return;
            }
            const bgmId = switched.id;
            host.setDiagnostic?.(`已改存《${label}》到配乐集`, true);
            host.showUndoToast(`已改存至配乐集《${label}》`, () => {
              void host
                .sendMessage({ type: 'REMOVE_BGM_FINGERPRINT', id: bgmId })
                .finally(() => host.refreshStatus());
            });
          })();
        },
      },
    );
    host.refreshStatus();
    return {
      ok: true,
      id: addedVpId,
      kind: 'voiceprint',
      message: `已识别为人声，收入 AI 音色库「${vpLabel}」`,
    };
  }

  const savedBgm = await saveAudioCaptureSafely(() =>
    host.sendMessage<AudioSaveResponse>({
      type: 'ADD_BGM_FINGERPRINT',
      label,
      severity: 'block',
      embedding: Array.from(fingerprint),
      pcmInt16,
      sourceItemId,
    }),
  );
  if (!savedBgm.ok) {
    const failMsg = formatAudioSaveFailureMessage('bgm', label);
    host.setDiagnostic?.(failMsg, false);
    host.refreshStatus();
    return { ok: false, kind: 'bgm', message: failMsg };
  }

  const addedBgmId = savedBgm.id;
  host.triggerDisgust();
  host.setDiagnostic?.(
    input.bgmDiagnosticMessage ?? `识别为背景配乐，已收录《${label}》到配乐集`,
    true,
  );
  host.showUndoToast(
    `识别为配乐，已收入配乐集《${label}》`,
    () => {
      void host
        .sendMessage({ type: 'REMOVE_BGM_FINGERPRINT', id: addedBgmId })
        .finally(() => host.refreshStatus());
    },
    vpCentroid
      ? {
          label: '改存为音色',
          tone: convertButtonTone,
          onClick: () => {
            void (async () => {
              const switched = await saveAudioCaptureSafely(() =>
                host.sendMessage<AudioSaveResponse>({
                  type: 'CONVERT_AUDIO_SAMPLE',
                  direction: 'bgm_to_voiceprint',
                  sourceId: addedBgmId,
                  label: vpLabel,
                  severity: 'block',
                  embedding: Array.from(vpCentroid),
                  sourceItemId,
                }),
              );
              host.refreshStatus();
              if (!switched.ok) {
                host.setDiagnostic?.('改存失败，原配乐记录已保留', true);
                return;
              }
              const vpId = switched.id;
              host.setDiagnostic?.(`已改存「${vpLabel}」到 AI 音色库`, true);
              host.showUndoToast(`已改存至 AI 音色库「${vpLabel}」`, () => {
                void host
                  .sendMessage({ type: 'REMOVE_VOICEPRINT', id: vpId })
                  .finally(() => host.refreshStatus());
              });
            })();
          },
        }
      : undefined,
  );
  host.refreshStatus();
  return {
    ok: true,
    id: addedBgmId,
    kind: 'bgm',
    message: input.bgmSuccessMessage ?? `已识别为配乐，收入配乐集《${label}》`,
  };
}

export interface DirectBgmCaptureInput {
  label: string;
  severity: 'block' | 'penalty';
  fingerprint: ArrayLike<number>;
  pcmInt16?: number[];
  sourceItemId?: string;
  severityTag?: string;
  toastText?: (label: string, tag: string) => string;
  resultText?: (label: string, tag: string, embedder?: 'dsp' | 'clap' | 'neural') => string;
}

export async function commitDirectBgmCapture(
  host: AudioFlowHost,
  input: DirectBgmCaptureInput,
): Promise<AudioCaptureActionResult> {
  const saved = await saveAudioCaptureSafely(() =>
    host.sendMessage<AudioSaveResponse>({
      type: 'ADD_BGM_FINGERPRINT',
      label: input.label,
      severity: input.severity,
      embedding: Array.from(input.fingerprint),
      pcmInt16: input.pcmInt16,
      sourceItemId: input.sourceItemId,
    }),
  );
  if (!saved.ok) {
    host.refreshStatus();
    return {
      ok: false,
      kind: 'bgm',
      message: formatAudioSaveFailureMessage('bgm', input.label),
    };
  }
  host.triggerDisgust();
  host.refreshStatus();
  const tag = input.severityTag ?? (input.severity === 'penalty' ? '记一笔' : '收进小窝');
  const addedId = saved.id;
  host.showUndoToast(
    input.toastText ? input.toastText(input.label, tag) : `已收录配乐「${input.label}」(${tag})`,
    () => {
      void host
        .sendMessage({ type: 'REMOVE_BGM_FINGERPRINT', id: addedId })
        .finally(() => host.refreshStatus());
    },
  );
  return {
    ok: true,
    id: addedId,
    kind: 'bgm',
    message: input.resultText
      ? input.resultText(input.label, tag, saved.embedder)
      : `已收录「${input.label}」(${tag})`,
  };
}

export interface DirectVoiceprintCaptureInput {
  label: string;
  severity: 'block' | 'penalty';
  centroid: ArrayLike<number>;
  sourceItemId?: string;
}

export async function commitDirectVoiceprintCapture(
  host: AudioFlowHost,
  input: DirectVoiceprintCaptureInput,
): Promise<AudioCaptureActionResult> {
  const saved = await saveAudioCaptureSafely(() =>
    host.sendMessage<AudioSaveResponse>({
      type: 'ADD_VOICEPRINT',
      label: input.label,
      severity: input.severity,
      embedding: Array.from(input.centroid),
      sourceItemId: input.sourceItemId,
    }),
  );
  if (!saved.ok) {
    host.refreshStatus();
    return {
      ok: false,
      kind: 'voiceprint',
      message: formatAudioSaveFailureMessage('voiceprint', input.label),
    };
  }
  host.triggerDisgust();
  host.refreshStatus();
  const tag = input.severity === 'penalty' ? '联合屏蔽' : '见声就杀';
  const addedId = saved.id;
  host.showUndoToast(`已记住「${input.label}」(${tag})`, () => {
    void host
      .sendMessage({ type: 'REMOVE_VOICEPRINT', id: addedId })
      .finally(() => host.refreshStatus());
  });
  return {
    ok: true,
    id: addedId,
    kind: 'voiceprint',
    message: `已记住「${input.label}」(${tag})`,
  };
}
