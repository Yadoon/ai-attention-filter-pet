/**
 * Read-only MAIN-world Vue hydration detector for Bilibili pages.
 *
 * Bilibili's SSR pages hydrate `#app`, `#biliMainHeader`, and video cards asynchronously
 * via Vue 3 (`__vue_app__` / `__vnode` / `__vueParentComponent`) or Vue 2 (`__vue__`).
 * Injecting DOM nodes into SSR cards before Vue finishes hydrating causes a hydration
 * mismatch that can drop `#biliMainHeader`. Instead of guessing a fixed timeout, this
 * probe observes Vue's actual runtime mount markers and notifies the isolated content
 * script as soon as hydration is truly complete.
 */

interface VueElement extends Element {
  __vue_app__?: unknown;
  __vue__?: unknown;
  __vnode?: unknown;
  __vueParentComponent?: unknown;
}

function hasVueMarker(el: Element | null): boolean {
  if (!el) return false;
  const v = el as VueElement;
  return Boolean(v.__vue_app__ || v.__vue__ || v.__vnode || v.__vueParentComponent);
}

function isPageHydrated(): boolean {
  const app = document.querySelector('#app');
  if (!app) {
    return document.readyState === 'complete';
  }
  if (!hasVueMarker(app)) {
    return false;
  }

  const header = document.querySelector('#biliMainHeader');
  const headerBar = document.querySelector('#biliMainHeader .bili-header__bar');
  if (header && !hasVueMarker(header) && !hasVueMarker(headerBar)) {
    return false;
  }

  const firstCard = document.querySelector('.video-page-card-small, .bili-video-card');
  if (firstCard && !hasVueMarker(firstCard)) {
    return false;
  }

  return true;
}

export default defineContentScript({
  matches: ['*://*.bilibili.com/*'],
  world: 'MAIN',
  runAt: 'document_idle',
  main() {
    let done = false;
    let rafId = 0;
    let pollTimer = 0;

    const finish = () => {
      if (done) return;
      done = true;
      observer.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
      if (pollTimer) clearTimeout(pollTimer);
      document.documentElement.dataset.afpHydrated = '1';
      window.postMessage({ source: 'afp-vue-hydrated' }, window.location.origin);
    };

    const scheduleFinish = () => {
      if (done || rafId) return;
      // Wait one animation frame after Vue attaches __vnode so post-mount effects settle.
      rafId = requestAnimationFrame(finish);
    };

    const check = () => {
      if (done) return;
      if (isPageHydrated()) {
        scheduleFinish();
      }
    };

    const observer = new MutationObserver(check);

    if (isPageHydrated()) {
      scheduleFinish();
      return;
    }

    observer.observe(document.documentElement, { childList: true, subtree: true });

    // Vue attaches __vue_app__/__vnode as JS properties without necessarily mutating DOM;
    // poll lightly until detected.
    const poll = () => {
      if (done) return;
      if (isPageHydrated()) {
        scheduleFinish();
        return;
      }
      pollTimer = window.setTimeout(poll, 120);
    };
    pollTimer = window.setTimeout(poll, 120);

    // Non-Vue fallback: if the page finished loading and #app still never mounted Vue,
    // unblock scanning rather than waiting forever.
    const armFallback = () => {
      window.setTimeout(() => {
        if (!done) finish();
      }, 6000);
    };
    if (document.readyState === 'complete') {
      armFallback();
    } else {
      window.addEventListener('load', armFallback, { once: true });
    }
  },
});
