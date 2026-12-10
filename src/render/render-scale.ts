export const RENDER_SCALES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export type RenderScale = 'auto' | typeof RENDER_SCALES[number];

const STORAGE_KEY = 'mobacraft.renderScale';

function parseRenderScale(value: unknown): RenderScale {
  return RENDER_SCALES.find(scale => String(scale) === value) ?? 'auto';
}

function readRenderScale(): RenderScale {
  try { return parseRenderScale(localStorage.getItem(STORAGE_KEY)); }
  catch { return 'auto'; }
}

export let renderScale = readRenderScale();

export function setRenderScale(value: string): void {
  renderScale = parseRenderScale(value);
  try { localStorage.setItem(STORAGE_KEY, String(renderScale)); }
  catch { /* Keep the current session setting. */ }
}
