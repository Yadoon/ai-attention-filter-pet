import { describe, expect, it } from 'vitest';
import {
  buildReleaseUrl,
  compareSemver,
  selectActiveUpdateBanner,
  type UpdateNoticeState,
} from '@/engine/update-notice';

describe('update-notice', () => {
  it('compares semver strings with or without leading v or build metadata', () => {
    expect(compareSemver('v0.3.4', '0.3.3')).toBeGreaterThan(0);
    expect(compareSemver('0.4.0', '0.3.9')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareSemver('0.3.3+5bcb82b', 'v0.3.3')).toBe(0);
    expect(compareSemver('0.3.2', '0.3.3')).toBeLessThan(0);
  });

  it('builds GitHub release tag URLs', () => {
    expect(buildReleaseUrl('0.3.4')).toBe(
      'https://github.com/Yadoon/ai-attention-filter-pet/releases/tag/v0.3.4',
    );
    expect(buildReleaseUrl('v0.3.4+abc')).toBe(
      'https://github.com/Yadoon/ai-attention-filter-pet/releases/tag/v0.3.4',
    );
  });

  it('returns just_updated banner when upgraded and not dismissed', () => {
    const state: UpdateNoticeState = {
      justUpdated: {
        fromVersion: '0.3.3',
        toVersion: '0.3.4',
        updatedAt: Date.now(),
        dismissed: false,
      },
    };
    const banner = selectActiveUpdateBanner(state, '0.3.4');
    expect(banner).toEqual({
      kind: 'just_updated',
      version: '0.3.4',
      fromVersion: '0.3.3',
      releaseUrl: 'https://github.com/Yadoon/ai-attention-filter-pet/releases/tag/v0.3.4',
    });

    expect(
      selectActiveUpdateBanner(
        { justUpdated: { ...state.justUpdated!, dismissed: true } },
        '0.3.4',
      ),
    ).toBeNull();
  });

  it('returns update_available banner for manual installs when newer version exists', () => {
    const state: UpdateNoticeState = {
      availableUpdate: {
        latestVersion: 'v0.3.5',
        releaseUrl: 'https://github.com/Yadoon/ai-attention-filter-pet/releases/tag/v0.3.5',
        checkedAt: Date.now(),
      },
    };
    expect(selectActiveUpdateBanner(state, '0.3.4')).toEqual({
      kind: 'update_available',
      version: '0.3.5',
      releaseUrl: 'https://github.com/Yadoon/ai-attention-filter-pet/releases/tag/v0.3.5',
    });

    // Dismissed for 0.3.5 -> hidden
    expect(
      selectActiveUpdateBanner(
        { availableUpdate: { ...state.availableUpdate!, dismissedVersion: '0.3.5' } },
        '0.3.4',
      ),
    ).toBeNull();

    // Already on 0.3.5 -> hidden
    expect(selectActiveUpdateBanner(state, '0.3.5')).toBeNull();
  });

  it('prioritizes update_available over just_updated when both are active', () => {
    const state: UpdateNoticeState = {
      justUpdated: {
        fromVersion: '0.3.3',
        toVersion: '0.3.4',
        updatedAt: Date.now(),
      },
      availableUpdate: {
        latestVersion: '0.3.5',
        releaseUrl: 'https://github.com/Yadoon/ai-attention-filter-pet/releases/tag/v0.3.5',
        checkedAt: Date.now(),
      },
    };
    expect(selectActiveUpdateBanner(state, '0.3.4')?.kind).toBe('update_available');
  });
});
