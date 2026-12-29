export interface VideoGeometryCandidate<T = unknown> {
  ref: T;
  top: number;
  bottom: number;
  width: number;
  height: number;
  paused: boolean;
  ended: boolean;
  readyState: number;
}

/**
 * Pick the active full-screen vertical-swipe player video on Douyin (`douyin.com/`).
 * Douyin keeps previous/current/next `<video>` slides mounted in the DOM simultaneously,
 * so we filter to full-viewport candidates, prefer actively playing ones, and break ties
 * by proximity to the vertical viewport center.
 */
export function selectActiveFullscreenVideo<T>(
  candidates: VideoGeometryCandidate<T>[],
  viewportHeight: number,
): T | null {
  const vh = Math.max(320, viewportHeight || 720);
  const centerY = vh / 2;

  const fullscreen = candidates.filter(
    (c) => c.height >= vh * 0.5 && c.width >= 240 && c.bottom > 0 && c.top < vh,
  );
  if (fullscreen.length === 0) return null;

  fullscreen.sort((a, b) => {
    const aPlaying = !a.paused && !a.ended && a.readyState >= 2 ? 1 : 0;
    const bPlaying = !b.paused && !b.ended && b.readyState >= 2 ? 1 : 0;
    if (aPlaying !== bPlaying) return bPlaying - aPlaying;

    const aCenterDist = Math.abs((a.top + a.bottom) / 2 - centerY);
    const bCenterDist = Math.abs((b.top + b.bottom) / 2 - centerY);
    return aCenterDist - bCenterDist;
  });

  return fullscreen[0].ref;
}

export interface DouyinSlideMeta {
  title: string;
  author: string;
  slideKey: string;
}

function cleanSlideText(raw: string | null | undefined, maxLen: number): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/**
 * Find the DOM slide container owning `video` so we never accidentally read
 * `[data-e2e="video-desc"]` from an offscreen previous/next slide in Douyin's swipe DOM.
 */
export function findDouyinSlideContainer(video: HTMLVideoElement): HTMLElement | null {
  const direct = video.closest<HTMLElement>(
    '[data-e2e="feed-active-video"], .swiper-slide-active, [data-e2e="feed-item"], [data-afp-douyin-id]',
  );
  if (direct) return direct;

  let cur: HTMLElement | null = video.parentElement;
  for (let depth = 0; depth < 8 && cur && cur !== document.body; depth++) {
    if (cur.querySelector('[data-e2e="video-desc"], [data-e2e="video-title"]')) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

export function extractActiveDouyinSlideMeta(
  video: HTMLVideoElement | null,
  doc: Document = document,
): DouyinSlideMeta {
  const scope: ParentNode =
    (video ? findDouyinSlideContainer(video) : null) ??
    doc.querySelector<HTMLElement>('[data-e2e="feed-active-video"], .swiper-slide-active') ??
    doc;

  const titleEl = scope.querySelector<HTMLElement>(
    '[data-e2e="video-desc"], [data-e2e="video-title"], h3, h2',
  );
  const authorEl = scope.querySelector<HTMLElement>(
    '[data-e2e="feed-video-nickname"], [data-e2e="user-info"] a, [class*="account-name"]',
  );

  const fallbackPageTitle = cleanSlideText(
    doc.title.replace(/\s*[-–—]\s*抖音.*$/, ''),
    40,
  );
  const title = cleanSlideText(titleEl?.textContent, 60) || fallbackPageTitle || '抖音视频';
  const author = cleanSlideText(authorEl?.textContent, 24).replace(/^@/, '');
  const src = video?.currentSrc || video?.src || 'dy-slide';
  const slideKey = `${src}|${title.slice(0, 24)}`;

  return { title, author, slideKey };
}

/**
 * Advance Douyin's full-screen vertical feed to the next video cleanly.
 */
export function triggerDouyinNextSlide(doc: Document = document): boolean {
  const nextBtn = doc.querySelector<HTMLElement>(
    '[data-e2e="video-switch-next-arrow"], .xgplayer-playswitch-next',
  );
  if (nextBtn) {
    nextBtn.click();
    return true;
  }
  const target = doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : doc;
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      code: 'ArrowDown',
      keyCode: 40,
      which: 40,
      bubbles: true,
      cancelable: true,
    }),
  );
  return true;
}
