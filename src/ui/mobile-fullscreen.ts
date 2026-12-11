import { isMobileTouchDevice } from '../input/touch-device.js';

type LandscapeOrientation = ScreenOrientation & { lock?: (mode: 'landscape') => Promise<void> };

let requesting = false;
let active = false;
let leaving = false;

async function lockLandscape(): Promise<void> {
  const orientation = window.screen.orientation as LandscapeOrientation | undefined;
  try { await orientation?.lock?.('landscape'); }
  catch { /* The game also works in portrait. */ }
}

function onFullscreenChange(): void {
  const root = document.documentElement;
  const fullscreen = document.fullscreenElement === root;
  if (fullscreen === active) return;

  active = fullscreen;
  root.classList.toggle('mobile-game-fullscreen', fullscreen);
  if (fullscreen) {
    if (!leaving) void lockLandscape();
  } else {
    try { window.screen.orientation?.unlock?.(); }
    catch { /* Orientation may be managed by the browser. */ }
    document.removeEventListener('fullscreenchange', onFullscreenChange);
  }

  // Resize the current Three.js renderer once the browser updates its viewport.
  window.requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

/** Invoke directly from the Play gesture, before any asynchronous match loading. */
export async function enterMobileFullscreen(): Promise<void> {
  if (requesting || active || !isMobileTouchDevice()) return;
  const root = document.documentElement;
  if (document.fullscreenElement || document.fullscreenEnabled === false ||
      typeof root.requestFullscreen !== 'function') return;

  requesting = true;
  leaving = false;
  document.addEventListener('fullscreenchange', onFullscreenChange);
  try {
    // The root contains the canvas, HUD, and dialogs mounted directly on body.
    await root.requestFullscreen({ navigationUI: 'hide' });
    onFullscreenChange();
    if (leaving) await exitMobileFullscreen();
  } catch {
    document.removeEventListener('fullscreenchange', onFullscreenChange);
  } finally {
    requesting = false;
  }
}

export async function exitMobileFullscreen(): Promise<void> {
  if (!active && !requesting) return;
  leaving = true;
  if (document.fullscreenElement !== document.documentElement) return;
  try { await document.exitFullscreen(); }
  catch { /* The browser may already be exiting fullscreen. */ }
}
