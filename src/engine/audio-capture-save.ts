export interface AudioSaveResponse {
  ok?: boolean;
  id?: string;
  embedder?: 'dsp' | 'clap' | 'neural';
  sampleCount?: number;
  error?: string;
}

export interface VerifiedAudioSave {
  ok: true;
  id: string;
  embedder?: 'dsp' | 'clap' | 'neural';
  sampleCount?: number;
}

export interface FailedAudioSave {
  ok: false;
  error: string;
}

export type CheckedAudioSave = VerifiedAudioSave | FailedAudioSave;

/**
 * Strictly verify that an ADD_BGM_FINGERPRINT / ADD_VOICEPRINT response
 * succeeded and returned a non-empty persisted record ID.
 */
export function verifyAudioSaveResponse(
  res: AudioSaveResponse | null | undefined,
): CheckedAudioSave {
  if (res?.ok === true && typeof res.id === 'string' && res.id.trim().length > 0) {
    return {
      ok: true,
      id: res.id.trim(),
      embedder: res.embedder,
      sampleCount: res.sampleCount,
    };
  }
  return {
    ok: false,
    error: res?.error || 'db-write-failed',
  };
}

/**
 * Execute an async audio save request and guarantee we never report success
 * unless the storage layer returns `{ ok: true, id: <non-empty> }`.
 */
export async function saveAudioCaptureSafely(
  request: () => Promise<AudioSaveResponse | null | undefined>,
): Promise<CheckedAudioSave> {
  try {
    const res = await request();
    return verifyAudioSaveResponse(res);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'save-request-failed',
    };
  }
}

export function formatAudioSaveFailureMessage(
  kind: 'bgm' | 'voiceprint',
  label: string,
): string {
  const target = kind === 'voiceprint' ? 'AI 音色库' : '配乐集';
  return `保存失败：「${label}」未能写入本地${target}，请稍后重试`;
}
