import type { JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { useHUDVersion } from './useHUD.js';
import { HudContainer } from './primitives.jsx';
import { TopBar } from './components/TopBar.jsx';
import { Minimap } from './components/Minimap.jsx';
import { Portrait } from './components/Portrait.jsx';
import { InfoPanel } from './components/InfoPanel.jsx';
import { ReinforceProgressPanel } from './components/ReinforcePanel.jsx';
import { ReinforceButtonsPanel } from './components/ReinforceBtnPanel.jsx';
import { ActionsGrid } from './components/ActionsGrid.jsx';
import { HeroAbilities } from './components/HeroAbilities.jsx';
import { HeroItems } from './components/HeroItems.jsx';
import { MobileHeroControls } from './components/MobileHeroControls.jsx';
import { mobileHero } from '../input/mobile-hero.js';
import { isTouchDevice } from '../input/touch-controls.js';
import { camera } from '../core/scene.js';
import { isCameraLocked } from '../render/camera-lock.js';
import { isShooterMode } from '../render/camera-fps.js';
import { applyZoom } from '../render/camera-zoom.js';
import { setHudHover } from '../input/camera.js';
import { CaptureBars } from './components/CaptureBars.jsx';

function HUDApp(): JSX.Element {
  useHUDVersion('hud');
  return <HUDLayout />;
}

function HUDLayout(): JSX.Element {
  const touch = isTouchDevice();
  return touch ? <TouchHUD /> : <DesktopHUD />;
}

function MobileZoom(): JSX.Element {
  const zoom = (step: number) => {
    if (!camera || isCameraLocked(camera) || isShooterMode()) return;
    camera.radius = applyZoom(camera.radius, step, camera.lowerRadiusLimit, camera.upperRadiusLimit);
  };
  return <div className="mobile-camera-zoom" role="group" aria-label="Масштаб камеры"
    onMouseEnter={() => setHudHover(true)} onMouseLeave={() => setHudHover(false)}>
    <button type="button" aria-label="Отдалить камеру" onClick={() => zoom(-160)}>−</button>
    <button type="button" aria-label="Приблизить камеру" onClick={() => zoom(160)}>+</button>
  </div>;
}

function TouchHUD(): JSX.Element {
  useHUDVersion('topbar');
  const id = mobileHero();
  return <>
    {id === undefined ? <DesktopHUD /> : <HudContainer className="mobile-hero-hud">
      <div className="mobile-hero-map"><Minimap /></div>
      <MobileHeroControls key={id} id={id} shop={<HeroItems mobile />} />
    </HudContainer>}
    {camera && !isCameraLocked(camera) && !isShooterMode() && <MobileZoom />}
  </>;
}

function DesktopHUD(): JSX.Element {
  return (
    <HudContainer>
      <Minimap />
      <Portrait />
      <InfoPanel />
      <ReinforceProgressPanel />
      <ReinforceButtonsPanel />
      <HeroItems />
      <HeroAbilities />
      <ActionsGrid />
    </HudContainer>
  );
}

function mount(): void {
  const topbarRootEl = document.getElementById('topbar-root');
  if (topbarRootEl) {
    createRoot(topbarRootEl).render(<TopBar />);
  }
  const hudRootEl = document.getElementById('hud-root');
  if (hudRootEl) {
    createRoot(hudRootEl).render(<HUDApp />);
  }
  const capRootEl = document.getElementById('capBarsContainer');
  if (capRootEl) {
    createRoot(capRootEl).render(<CaptureBars />);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount);
} else {
  mount();
}
