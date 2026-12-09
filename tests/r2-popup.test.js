import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/net/multiplayer.ts', import.meta.url), 'utf8');
const popupCode = ts.transpileModule(
  source.slice(source.indexOf('let _bootTimer'), source.indexOf('function _updateNetHUD')),
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
).outputText;

function loadingScreen() {
  const track = { classList: { toggle: (_name, active) => { track.indeterminate = active; } }, setAttribute() {} };
  const fill = { style: {}, parentElement: track };
  const label = {};
  const dialog = {
    open: false,
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
  const elements = { 'webTransport-load-fill': fill, 'webTransport-load-label': label };
  let rendered;
  let settled;
  const context = vm.createContext({
    document: { querySelector: () => dialog, getElementById: id => elements[id] },
    window: {}, resetR2Progress() {}, console: { log() {} }, setInterval: () => 1, clearInterval() {},
    setTimeout: resolve => { settled = resolve; },
    waitForMatchFrame: () => new Promise(resolve => { rendered = resolve; }),
    createBootTimer: () => ({ start() {}, stop: () => 0, elapsedMs: () => 0 }),
    formatBootTime: () => '0s', _updateNetHUD() {},
  });
  vm.runInContext(popupCode, context);
  return { context, dialog, fill, track, render: () => rendered(), settle: () => settled() };
}

describe('match loading screen', () => {
  it('keeps one nondecreasing bar across model counts, unknown sizes, and map downloads', () => {
    const { context, dialog, fill, track } = loadingScreen();
    context._setLoadingUI(true);
    assert.equal(dialog.open, true);
    context._modelProgress(0, .12, 'Heroes')({ loaded: 4, total: 4, label: 'Hero' });
    assert.equal(fill.style.width, '12%');
    context._modelProgress(.12, .25, 'Models')({ loaded: 1, total: 4, label: 'Model' });
    assert.equal(fill.style.width, '15%');
    context._updateMapLoadBar(.6, 'Downloading map');
    assert.equal(fill.style.width, '67%');
    context._updateMapLoadBar(null, 'Unknown size');
    assert.equal(fill.style.width, '67%');
    assert.equal(track.indeterminate, true);
    context._updateMapLoadBar(.4, 'Downloading map');
    assert.equal(fill.style.width, '67%');
    assert.equal(track.indeterminate, false);
    context._setLoadingUI(false);
    assert.equal(dialog.open, false);
    context._setLoadingUI(true);
    assert.equal(fill.style.width, '0%');
  });

  it('only reaches 100 percent after the assembled battlefield renders', async () => {
    const { context, dialog, fill, render, settle } = loadingScreen();
    context._setLoadingUI(true);
    context._updateMapLoadBar(1, 'Map ready');
    const finish = context._finishMatchLoading();
    assert.equal(fill.style.width, '96%');
    render();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(fill.style.width, '100%');
    assert.equal(dialog.open, true);
    settle();
    await finish;
    context._setLoadingUI(false);
    assert.equal(dialog.open, false);
  });
});
