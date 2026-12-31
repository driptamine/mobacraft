import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { filterHeroes, type RecruitableHero } from '../../stats/races/heroes.js';
import { assetUrl, modelUrl } from '../render/assets.js';
import { loadGltf, stripRootMotion, type GltfContainer } from '../render/gltf-models.js';
import { findEditorHero, heroEditorId, heroEditorSlug } from './hero-editor-route.js';
import './hero-editor.css';

type EditorHero = Pick<RecruitableHero, 'name' | 'title' | 'model' | 'icon' | 'animations' | 'weapon'>;
type Catalog = 'dota' | 'mint';

const titleCase = (title: string) =>
  title.replace(/(^|\s)\p{Ll}/gu, letter => letter.toUpperCase());

const mintHeroes: EditorHero[] = filterHeroes(null, '')
  .filter(hero => hero.model?.startsWith('/mint-models/'))
  .sort((a, b) => a.title.localeCompare(b.title));
const dotaHeroes: EditorHero[] = filterHeroes(null, '')
  .filter(hero => hero.available && !hero.model?.startsWith('/mint-models/'));
const editorHeroes = [...mintHeroes, ...dotaHeroes];

function firstClip(hero: EditorHero, clips: THREE.AnimationClip[]): number {
  const names = hero.animations as Record<string, string> | undefined;
  const attacks = hero.weapon === 'sword' ? [names?.melee, names?.firing] : [names?.firing, names?.melee];
  for (const name of attacks) {
    const index = clips.findIndex(clip => clip.name === name);
    if (index !== -1) return index;
  }
  const index = clips.findIndex(clip => /^(?:attack|melee)/i.test(clip.name));
  if (index !== -1) return index;
  return Math.max(0, clips.findIndex(clip => clip.name === names?.idle));
}

export function mountHeroEditor(): void {
  const initialHero = findEditorHero(location.pathname, editorHeroes);
  const initialCatalog: Catalog = initialHero && !initialHero.model?.startsWith('/mint-models/') ? 'dota' : 'mint';
  const page = document.createElement('main');
  page.className = 'hero-editor';
  page.innerHTML = `
    <header class="hero-editor-header">
      <h1>Редактор героев</h1><a href="/">← В игру</a>
    </header>
    <div class="hero-editor-workspace">
      <aside class="hero-editor-library" aria-label="Каталог героев">
        <div class="hero-editor-tabs" role="tablist" aria-label="Коллекции героев">
          <button id="hero-editor-dota" type="button" role="tab" aria-selected="${initialCatalog === 'dota'}" aria-controls="hero-editor-catalog" data-catalog="dota" tabindex="${initialCatalog === 'dota' ? 0 : -1}">dota2-models</button>
          <button id="hero-editor-mint" type="button" role="tab" aria-selected="${initialCatalog === 'mint'}" aria-controls="hero-editor-catalog" data-catalog="mint" tabindex="${initialCatalog === 'mint' ? 0 : -1}">mint-models</button>
        </div>
        <div id="hero-editor-catalog" role="tabpanel" aria-labelledby="hero-editor-${initialCatalog}">
          <input type="search" aria-label="Поиск героев" placeholder="Поиск по имени" autocomplete="off">
          <div class="hero-editor-grid"></div>
          <p class="hero-editor-empty" hidden>Герои не найдены</p>
        </div>
      </aside>
      <div class="hero-editor-splitter" role="separator" tabindex="0" title="Перетащите, чтобы изменить размер панелей" aria-label="Размер каталога героев" aria-controls="hero-editor-catalog hero-editor-viewer" aria-orientation="vertical" aria-valuemin="0" aria-valuemax="100"></div>
      <section id="hero-editor-viewer" class="hero-editor-viewer" aria-label="Просмотр героя">
        <div class="hero-editor-toolbar">
          <h2>Просмотр модели</h2>
          <div class="hero-editor-playback">
            <select aria-label="Анимация" disabled><option>Анимация</option></select>
            <button type="button" disabled>Пауза</button>
          </div>
        </div>
        <div class="hero-editor-stage">
          <p class="hero-editor-status" role="status">Выберите героя в каталоге</p>
          <p class="hero-editor-controls-hint">ЛКМ — вращение · ПКМ или Shift+ЛКМ — сдвиг · колесо — масштаб</p>
        </div>
      </section>
    </div>`;
  document.body.classList.add('hero-editor-body');
  document.body.replaceChildren(page);

  const search = page.querySelector<HTMLInputElement>('input')!;
  const workspace = page.querySelector<HTMLDivElement>('.hero-editor-workspace')!;
  const library = page.querySelector<HTMLElement>('.hero-editor-library')!;
  const splitter = page.querySelector<HTMLDivElement>('.hero-editor-splitter')!;
  const tabs = Array.from(page.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const panel = page.querySelector<HTMLElement>('[role="tabpanel"]')!;
  const grid = page.querySelector<HTMLDivElement>('.hero-editor-grid')!;
  const empty = page.querySelector<HTMLParagraphElement>('.hero-editor-empty')!;
  const heading = page.querySelector<HTMLHeadingElement>('h2')!;
  const stage = page.querySelector<HTMLDivElement>('.hero-editor-stage')!;
  const status = page.querySelector<HTMLParagraphElement>('.hero-editor-status')!;
  const clips = page.querySelector<HTMLSelectElement>('select')!;
  const pause = page.querySelector<HTMLButtonElement>('.hero-editor-playback button')!;
  let catalog: Catalog = initialCatalog;
  let selected: EditorHero | undefined;
  let requested = 0;
  let loading = false;
  let closed = false;
  let viewer: ReturnType<typeof createViewer> | undefined;

  const mobileLayout = () => window.matchMedia('(max-width: 690px)').matches;
  function panelLimits(): { min: number; max: number; total: number } {
    const total = mobileLayout() ? workspace.clientHeight : workspace.clientWidth;
    const min = Math.min(mobileLayout() ? 145 : 220, total * .35);
    const max = Math.max(min, total - (mobileLayout() ? 180 : 240));
    return { min, max, total };
  }

  function updateSplitterLabel(): void {
    const mobile = mobileLayout();
    const { min, max, total } = panelLimits();
    const size = mobile ? library.getBoundingClientRect().height : library.getBoundingClientRect().width;
    const percent = total ? Math.round(size / total * 100) : 0;
    splitter.setAttribute('aria-orientation', mobile ? 'horizontal' : 'vertical');
    splitter.setAttribute('aria-valuemin', String(total ? Math.round(min / total * 100) : 0));
    splitter.setAttribute('aria-valuemax', String(total ? Math.round(max / total * 100) : 100));
    splitter.setAttribute('aria-valuenow', String(percent));
    splitter.setAttribute('aria-valuetext', `${mobile ? 'Высота' : 'Ширина'} каталога ${percent}%`);
  }

  function setPanelSize(size: number): void {
    const { min, max } = panelLimits();
    workspace.style.setProperty(mobileLayout() ? '--library-height' : '--library-width', `${Math.min(max, Math.max(min, size))}px`);
    updateSplitterLabel();
  }

  splitter.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    splitter.setPointerCapture(event.pointerId);
    workspace.classList.add('is-resizing');
  });
  splitter.addEventListener('pointermove', event => {
    if (!splitter.hasPointerCapture(event.pointerId)) return;
    const bounds = workspace.getBoundingClientRect();
    setPanelSize(mobileLayout() ? bounds.bottom - event.clientY : event.clientX - bounds.left);
  });
  const finishResize = () => workspace.classList.remove('is-resizing');
  splitter.addEventListener('pointerup', finishResize);
  splitter.addEventListener('pointercancel', finishResize);
  splitter.addEventListener('lostpointercapture', finishResize);
  splitter.addEventListener('keydown', event => {
    const mobile = mobileLayout();
    const { min, max } = panelLimits();
    const key = event.key;
    const delta = mobile ? (key === 'ArrowUp' ? 16 : key === 'ArrowDown' ? -16 : 0)
      : (key === 'ArrowRight' ? 16 : key === 'ArrowLeft' ? -16 : 0);
    if (!delta && key !== 'Home' && key !== 'End') return;
    event.preventDefault();
    const current = mobile ? library.getBoundingClientRect().height : library.getBoundingClientRect().width;
    setPanelSize(key === 'Home' ? min : key === 'End' ? max : current + delta);
  });
  splitter.addEventListener('dblclick', () => {
    workspace.style.removeProperty(mobileLayout() ? '--library-height' : '--library-width');
    updateSplitterLabel();
  });
  window.addEventListener('resize', updateSplitterLabel);
  requestAnimationFrame(updateSplitterLabel);

  function updateSelection(): void {
    for (const card of grid.querySelectorAll('button')) {
      card.setAttribute('aria-pressed', String(card.dataset.hero === selected?.name));
    }
  }

  function updateGrid(): void {
    const query = search.value.trim().toLowerCase().replace(/[-_]/g, ' ');
    const heroes = catalog === 'mint'
      ? mintHeroes.filter(hero => hero.title.toLowerCase().includes(query))
      : filterHeroes(null, query).filter(hero => hero.available && !hero.model?.startsWith('/mint-models/'));
    grid.replaceChildren(...heroes.map(hero => {
      const card = document.createElement('button');
      card.type = 'button';
      card.dataset.hero = hero.name;
      const name = document.createElement('span');
      name.textContent = titleCase(hero.title);
      if (hero.icon) {
        const portrait = document.createElement('img');
        portrait.src = assetUrl(hero.icon) ?? '';
        portrait.alt = '';
        portrait.loading = 'lazy';
        portrait.decoding = 'async';
        card.append(portrait);
      }
      card.append(name);
      card.addEventListener('click', () => selectHero(hero));
      return card;
    }));
    empty.hidden = heroes.length > 0;
    updateSelection();
  }

  function setStatus(message: string): void {
    status.textContent = message;
    status.hidden = !message;
  }

  function clearPreview(message: string): void {
    viewer?.clear();
    clips.disabled = pause.disabled = true;
    clips.replaceChildren(new Option('Анимация'));
    pause.textContent = 'Пауза';
    setStatus(message);
  }

  function selectHero(hero: EditorHero, updateUrl = true): void {
    selected = hero;
    requested++;
    heading.textContent = titleCase(hero.title);
    updateSelection();
    clearPreview('Загрузка модели…');
    if (updateUrl) {
      const path = `/editor/${heroEditorSlug(hero.title)}`;
      if (location.pathname !== path) history.pushState(null, '', path);
    }
    void loadSelection();
  }

  function selectCatalog(next: Catalog, updateUrl = true): void {
    if (catalog === next) return;
    catalog = next;
    selected = undefined;
    requested++;
    heading.textContent = 'Просмотр модели';
    clearPreview('Выберите героя в каталоге');
    for (const tab of tabs) {
      const active = tab.dataset.catalog === catalog;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active) panel.setAttribute('aria-labelledby', tab.id);
    }
    search.value = '';
    grid.scrollTop = 0;
    updateGrid();
    if (updateUrl) history.pushState(null, '', '/editor/');
  }

  function applyRoute(): void {
    const hero = findEditorHero(location.pathname, editorHeroes);
    const next: Catalog = hero && !hero.model?.startsWith('/mint-models/') ? 'dota' : 'mint';
    if (next !== catalog) selectCatalog(next, false);
    if (hero) {
      search.value = '';
      updateGrid();
      selectHero(hero, false);
    } else {
      selected = undefined;
      requested++;
      heading.textContent = 'Просмотр модели';
      clearPreview(heroEditorId(location.pathname) ? 'Герой не найден' : 'Выберите героя в каталоге');
      updateSelection();
    }
  }

  async function loadSelection(): Promise<void> {
    const hero = selected;
    if (loading || !hero?.model || closed) return;
    loading = true;
    const ticket = requested;
    const url = modelUrl('/' + hero.model.replace(/^\/+/, ''));
    try {
      viewer ??= createViewer(stage);
      const asset = await loadGltf(url);
      if (closed || ticket !== requested) {
        disposeEditorModel(asset);
        return;
      }
      viewer.show(asset);
      if (!asset.animations.length) {
        clips.replaceChildren(new Option('Без анимаций'));
        setStatus('');
        return;
      }
      clips.replaceChildren(...asset.animations.map((clip, index) => new Option(clip.name, String(index))));
      clips.selectedIndex = firstClip(hero, asset.animations);
      viewer.play(clips.selectedIndex);
      clips.disabled = pause.disabled = false;
      setStatus('');
    } catch (error) {
      if (ticket === requested && !closed) {
        const reason = error instanceof Error ? error.message : String(error);
        setStatus(`Не удалось открыть модель. ${reason}`);
      }
    } finally {
      loading = false;
      if (ticket !== requested && !closed) void loadSelection();
    }
  }

  for (const tab of tabs) {
    tab.addEventListener('click', () => selectCatalog(tab.dataset.catalog as Catalog));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - tabs.indexOf(tab);
      tabs[index].click();
      tabs[index].focus();
    });
  }
  search.addEventListener('input', updateGrid);
  clips.addEventListener('change', () => {
    viewer?.play(clips.selectedIndex);
    pause.textContent = 'Пауза';
  });
  pause.addEventListener('click', () => {
    pause.textContent = viewer?.togglePaused() ? 'Продолжить' : 'Пауза';
  });
  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    closed = true;
    viewer?.dispose();
    window.removeEventListener('resize', updateSplitterLabel);
  });
  window.addEventListener('popstate', applyRoute);
  updateGrid();
  if (initialHero) selectHero(initialHero, false);
  else if (heroEditorId(location.pathname)) setStatus('Герой не найден');
}

function disposeEditorModel(model: GltfContainer): void {
  const images = new Set<ImageBitmap>();
  for (const object of model.meshes) {
    const mesh = object as THREE.Mesh;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture && typeof ImageBitmap !== 'undefined' && value.image instanceof ImageBitmap) {
          images.add(value.image);
        }
      }
    }
    if (object instanceof THREE.SkinnedMesh) object.skeleton.dispose();
  }
  model.dispose();
  for (const image of images) image.close();
}

function createViewer(stage: HTMLElement) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.domElement.setAttribute('aria-label', 'Интерактивный просмотр модели');
  stage.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const actor = new THREE.Group();
  const key = new THREE.DirectionalLight(0xffedcc, 3);
  key.position.set(3, 5, 5);
  const rim = new THREE.DirectionalLight(0xb8d9ff, 2);
  rim.position.set(-4, 3, -4);
  scene.add(actor, key, rim, new THREE.HemisphereLight(0xe9f2ff, 0x74717a, 2.2));

  const camera = new THREE.PerspectiveCamera(36, 1, .02, 60);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = true;
  controls.screenSpacePanning = true;
  controls.minDistance = .65;
  controls.maxDistance = 16;

  let model: GltfContainer | undefined;
  let mixer: THREE.AnimationMixer | undefined;
  let action: THREE.AnimationAction | undefined;
  let paused = true;
  let frame = 0;
  let previous = 0;
  let fitRadius = 1;

  function paint(time: number): void {
    frame = 0;
    if (!paused && mixer) mixer.update(previous ? Math.min((time - previous) / 1000, .05) : 0);
    previous = time;
    renderer.render(scene, camera);
    if (!paused) requestPaint();
  }

  function requestPaint(): void {
    if (!frame && !document.hidden) frame = requestAnimationFrame(paint);
  }

  function resetView(): void {
    controls.target.set(0, 0, 0);
    const limit = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect));
    camera.position.set(.42, .10, 1).normalize().multiplyScalar(fitRadius / Math.sin(limit));
    controls.maxDistance = Math.max(16, camera.position.length() * 2);
    controls.update();
  }

  const observer = new ResizeObserver(() => {
    if (!stage.clientWidth || !stage.clientHeight) return;
    camera.aspect = stage.clientWidth / stage.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    requestPaint();
  });
  observer.observe(stage);
  controls.addEventListener('change', requestPaint);
  function visibilityChanged(): void {
    previous = 0;
    if (!document.hidden) requestPaint();
  }
  document.addEventListener('visibilitychange', visibilityChanged);

  function clear(): void {
    if (model) {
      mixer?.stopAllAction();
      mixer?.uncacheRoot(model.scene);
      disposeEditorModel(model);
    }
    model = mixer = action = undefined;
    paused = true;
    previous = 0;
    requestPaint();
  }

  return {
    clear,
    show(asset: GltfContainer) {
      model = asset;
      const bounds = new THREE.Box3().setFromObject(asset.scene, true);
      // Baked bounds include weapons that swing outside the resting pose.
      const previewBounds = asset.scene.userData.previewBounds;
      if (Array.isArray(previewBounds) && previewBounds.length === 6 && previewBounds.every(Number.isFinite)) {
        bounds.expandByPoint(new THREE.Vector3().fromArray(previewBounds));
        bounds.expandByPoint(new THREE.Vector3().fromArray(previewBounds, 3));
      }
      const size = bounds.getSize(new THREE.Vector3());
      const scale = 2 / Math.max(size.x, size.y, size.z, .01);
      actor.scale.setScalar(scale);
      actor.position.copy(bounds.getCenter(new THREE.Vector3())).multiplyScalar(-scale);
      fitRadius = Math.max(size.y * scale * .62, size.x * scale * .56, size.z * scale * .45, .55);
      actor.add(asset.scene);
      mixer = new THREE.AnimationMixer(asset.scene);
      resetView();
      requestPaint();
    },
    play(index: number) {
      const clip = model?.animations[index];
      if (!clip || !mixer) return;
      mixer.stopAllAction();
      stripRootMotion(clip);
      action = mixer.clipAction(clip).reset().play();
      paused = false;
      previous = 0;
      requestPaint();
    },
    togglePaused() {
      if (!action) return true;
      paused = !paused;
      action.paused = paused;
      previous = 0;
      requestPaint();
      return paused;
    },
    dispose() {
      clear();
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      document.removeEventListener('visibilitychange', visibilityChanged);
      renderer.dispose();
    },
  };
}
