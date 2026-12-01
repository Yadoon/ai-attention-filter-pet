import type { FilterDecision, NormalizedItem } from '@/types/item';
import { applySkinUiTokens, getActivePetSkin } from '@/ui/pet-skins';

const INSPECTOR_HOST_ID = 'afp-decision-inspector-host';

const STYLES = `
  :host {
    all: initial;
    position: fixed;
    z-index: 2147483647;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: var(--at-text, #3A2B20);
  }

  * {
    box-sizing: border-box;
  }

  .receipt-wrap {
    width: 336px;
    max-width: calc(100vw - 24px);
    filter: drop-shadow(0 14px 28px rgba(30, 22, 16, 0.22));
    animation: popIn 130ms ease-out;
  }

  .card {
    border-radius: 14px 14px 0 0;
    background: var(--at-surface, #FFFDF9);
    border: 1px solid var(--at-border, #E5D9C3);
    border-bottom: none;
    padding: 13px 15px 11px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .zig {
    display: block;
    width: 100%;
    height: 9px;
    color: var(--at-surface, #FFFDF9);
  }

  @keyframes popIn {
    from { opacity: 0; transform: translateY(4px) scale(0.97); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 9px;
    border-bottom: 1.5px dashed var(--at-border, #E5D9C3);
  }

  .title-wrap {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 13px;
    font-weight: 700;
    color: var(--at-text, #3A2B20);
  }

  .stamp {
    width: 24px;
    height: 24px;
    border-radius: 999px;
    background: var(--at-accent-soft, rgba(176, 114, 67, 0.13));
    border: 1px solid var(--at-accent, #B07243);
    color: var(--at-accent, #B07243);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .verdict {
    font-size: 10px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 999px;
  }

  .verdict.blocked {
    background: var(--at-danger-soft, rgba(196, 81, 71, 0.12));
    border: 1px solid var(--at-danger, #C45147);
    color: var(--at-danger, #C45147);
  }

  .verdict.passed {
    background: var(--at-positive-soft, rgba(61, 139, 110, 0.12));
    border: 1px solid var(--at-positive, #3D8B6E);
    color: var(--at-positive, #3D8B6E);
  }

  .close-btn {
    border: none;
    background: transparent;
    color: var(--at-muted, #8A7563);
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
    padding: 2px 4px;
  }

  .close-btn:hover {
    color: var(--at-text, #3A2B20);
  }

  .video-meta {
    font-size: 11px;
    color: var(--at-text, #3A2B20);
    background: var(--at-surface-subtle, #F2EAE0);
    border-radius: 8px;
    padding: 8px 10px;
    line-height: 1.45;
  }

  .video-title {
    font-weight: 600;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .video-sub {
    margin-top: 3px;
    color: var(--at-muted, #8A7563);
    font-size: 10px;
  }

  .step {
    background: var(--at-bg, #FAF5EB);
    border: 1px solid var(--at-border, #E5D9C3);
    border-radius: 9px;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .step-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 11px;
    font-weight: 600;
    color: var(--at-text, #3A2B20);
  }

  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-weight: 700;
  }

  .bar-track {
    height: 5px;
    border-radius: 999px;
    background: var(--at-surface-subtle, #F2EAE0);
    overflow: hidden;
  }

  .bar-fill {
    height: 100%;
    border-radius: 999px;
  }

  .bar-neg {
    background: var(--at-danger, #C45147);
  }

  .bar-pos {
    background: var(--at-positive, #3D8B6E);
  }

  .desc {
    font-size: 11px;
    color: var(--at-muted, #8A7563);
    line-height: 1.4;
  }

  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .pill {
    font-size: 10px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--at-surface, #FFFDF9);
    color: var(--at-muted, #8A7563);
    border: 1px solid var(--at-border, #E5D9C3);
  }

  .pill.warn {
    background: var(--at-danger-soft, rgba(196, 81, 71, 0.12));
    color: var(--at-danger, #C45147);
    border-color: var(--at-danger, #C45147);
  }

  .pill.good {
    background: var(--at-positive-soft, rgba(61, 139, 110, 0.12));
    color: var(--at-positive, #3D8B6E);
    border-color: var(--at-positive, #3D8B6E);
  }

  .formula {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 9px;
    border-top: 1.5px dashed var(--at-border, #E5D9C3);
    font-size: 11px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }

  .formula-eq {
    color: var(--at-text, #3A2B20);
    font-weight: 700;
  }

  .formula-res.blocked {
    color: var(--at-danger, #C45147);
    font-weight: 700;
  }

  .formula-res.passed {
    color: var(--at-positive, #3D8B6E);
    font-weight: 700;
  }
`;

function formatCount(n?: number): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '未知';
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  return String(Math.round(n));
}

function formatDuration(sec?: number): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return '未知';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let activeCleanup: (() => void) | null = null;

export function closeDecisionInspector(): void {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
  document.getElementById(INSPECTOR_HOST_ID)?.remove();
}

/**
 * Show a warm hand-journal Decision Receipt anchored near the clicked element,
 * dynamically styled with the active PetThemePack's tokens and synecdoche seal.
 */
export function openDecisionInspector(
  anchorEl: HTMLElement,
  item: NormalizedItem,
  decision: FilterDecision,
): void {
  closeDecisionInspector();

  const skin = getActivePetSkin();
  const host = document.createElement('div');
  host.id = INSPECTOR_HOST_ID;
  applySkinUiTokens(host, skin);
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = STYLES;

  const d = decision.debug;
  const views = item.metrics?.views;
  const likes = item.metrics?.likes;
  const danmaku = item.metrics?.danmaku;
  const likeRateText =
    typeof views === 'number' && views > 0 && typeof likes === 'number'
      ? `${((likes / views) * 100).toFixed(1)}%`
      : '未知 (无接口点赞)';

  const verdictLabel = decision.blocked ? '已挡下' : '放行';
  const negPct = d ? Math.min(100, Math.round(d.maxNeg * 100)) : 0;
  const posPct = d ? Math.min(100, Math.round(d.maxPos * 100)) : 0;
  const sigDelta = d?.signalDelta ?? 0;
  const sigText = sigDelta === 0 ? '0.00' : `${sigDelta > 0 ? '+' : ''}${sigDelta.toFixed(2)}`;
  const posPenalty = d ? Math.max(0, d.maxNeg + sigDelta - decision.score) : 0;

  const signalNotesHtml =
    d?.signalNotes && d.signalNotes.length > 0
      ? d.signalNotes
          .map((note) => {
            const cls = note.includes('+') ? 'warn' : 'good';
            return `<span class="pill ${cls}">${escapeHtml(note)}</span>`;
          })
          .join('')
      : '<span class="pill">无明显异常加减分</span>';

  const stepsHtml =
    decision.layer === 'L1'
      ? `
        <div class="step">
          <div class="step-head"><span>① L1 硬规则判定</span><span class="mono">${decision.blocked ? '命中拦截' : '白名单放行'}</span></div>
          <div class="desc">${escapeHtml(decision.reason ?? '命中关键词或 UP 主规则')}</div>
        </div>`
      : d
        ? `
        <div class="step">
          <div class="step-head">
            <span>① 语义对比（Top-3 负样本）</span>
            <span class="mono" style="color:var(--at-danger)">${d.maxNeg.toFixed(3)}</span>
          </div>
          <div class="bar-track"><div class="bar-fill bar-neg" style="width:${negPct}%"></div></div>
          <div class="desc">${
            d.matchedNegTitle
              ? `最像历史投喂：《${escapeHtml(d.matchedNegTitle)}》`
              : '负样本库暂无可比样本'
          }</div>
        </div>

        <div class="step">
          <div class="step-head">
            <span>② 白库保护（正样本库）</span>
            <span class="mono" style="color:var(--at-positive)">${
              d.effectivePos > 0 ? `-${posPenalty.toFixed(2)} (已生效)` : `${d.maxPos.toFixed(3)} (未达门槛)`
            }</span>
          </div>
          <div class="bar-track"><div class="bar-fill bar-pos" style="width:${posPct}%"></div></div>
          <div class="desc">${
            d.matchedPosTitle
              ? `最像白库：《${escapeHtml(d.matchedPosTitle)}》`
              : '尚未建立白库保护样本'
          }</div>
        </div>

        <div class="step">
          <div class="step-head">
            <span>③ 外显体检（接口 + DOM）</span>
            <span class="mono" style="color:${
              sigDelta > 0 ? 'var(--at-danger)' : sigDelta < 0 ? 'var(--at-positive)' : 'var(--at-muted)'
            }">${sigText}</span>
          </div>
          <div class="pills">
            <span class="pill">播放 ${formatCount(views)}</span>
            <span class="pill">点赞 ${likeRateText}</span>
            <span class="pill">弹幕 ${formatCount(danmaku)}</span>
            <span class="pill">时长 ${formatDuration(item.duration_sec)}</span>
            <span class="pill ${item.is_followed ? 'good' : ''}">${item.is_followed ? '已关注 UP' : '未关注'}</span>
          </div>
          <div class="pills">${signalNotesHtml}</div>
        </div>

        <div class="formula">
          <span class="formula-eq">${d.maxNeg.toFixed(2)} ${
            posPenalty > 0 ? `- ${posPenalty.toFixed(2)}` : '- 0.00'
          } ${sigDelta >= 0 ? `+ ${sigDelta.toFixed(2)}` : `- ${Math.abs(sigDelta).toFixed(2)}`} = ${decision.score.toFixed(2)}</span>
          <span class="formula-res ${decision.blocked ? 'blocked' : 'passed'}">${
            decision.blocked ? `> ${d.threshold.toFixed(2)} 拦截` : `≤ ${d.threshold.toFixed(2)} 放行`
          }</span>
        </div>`
        : `
        <div class="step">
          <div class="step-head"><span>判定详情</span><span class="mono">${decision.layer}</span></div>
          <div class="desc">${escapeHtml(decision.reason ?? '暂无详细评分数据')}</div>
        </div>`;

  const wrap = document.createElement('div');
  wrap.className = 'receipt-wrap';
  wrap.innerHTML = `
    <div class="card">
      <div class="header">
        <div class="title-wrap">
          <span class="stamp">${skin.synecdocheSvg}</span>
          <span>${escapeHtml(skin.copy.receiptTitle)}</span>
          <span class="verdict ${decision.blocked ? 'blocked' : 'passed'}">${verdictLabel}</span>
        </div>
        <button type="button" class="close-btn" data-role="close" title="关闭">×</button>
      </div>

      <div class="video-meta">
        <div class="video-title">${escapeHtml(item.title)}</div>
        <div class="video-sub">UP主：${escapeHtml(item.author_name || '未知')}${
          item.zone ? ` · 分区：${escapeHtml(item.zone)}` : ''
        } · ${escapeHtml(item.item_id)}</div>
      </div>

      ${stepsHtml}
    </div>
    <svg class="zig" viewBox="0 0 320 10" preserveAspectRatio="none" aria-hidden="true">
      <path fill="currentColor" d="M0,0 L320,0 L320,10 L310,2 L300,10 L290,2 L280,10 L270,2 L260,10 L250,2 L240,10 L230,2 L220,10 L210,2 L200,10 L190,2 L180,10 L170,2 L160,10 L150,2 L140,10 L130,2 L120,10 L110,2 L100,10 L90,2 L80,10 L70,2 L60,10 L50,2 L40,10 L30,2 L20,10 L10,2 L0,10 Z"/>
    </svg>
  `;

  shadow.append(style, wrap);
  document.body.appendChild(host);

  const rect = anchorEl.getBoundingClientRect();
  const cardWidth = 336;
  const cardHeight = Math.min(460, wrap.getBoundingClientRect().height || 380);
  const left = Math.min(
    Math.max(12, rect.left + rect.width / 2 - cardWidth / 2),
    window.innerWidth - cardWidth - 12,
  );
  const top =
    rect.bottom + 10 + cardHeight < window.innerHeight
      ? rect.bottom + 10
      : Math.max(12, rect.top - cardHeight - 10);
  host.style.left = `${Math.round(left)}px`;
  host.style.top = `${Math.round(top)}px`;

  shadow.querySelector('[data-role="close"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeDecisionInspector();
  });

  const onOutsideClick = (e: MouseEvent) => {
    if (!host.contains(e.target as Node)) {
      closeDecisionInspector();
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') closeDecisionInspector();
  };

  window.setTimeout(() => {
    document.addEventListener('click', onOutsideClick, true);
    document.addEventListener('keydown', onKeyDown, true);
  }, 0);

  activeCleanup = () => {
    document.removeEventListener('click', onOutsideClick, true);
    document.removeEventListener('keydown', onKeyDown, true);
  };
}
