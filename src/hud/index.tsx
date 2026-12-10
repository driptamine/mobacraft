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
import { CaptureBars } from './components/CaptureBars.jsx';

function HUDApp(): JSX.Element {
  useHUDVersion('hud');
  return <HUDLayout />;
}

function HUDLayout(): JSX.Element {
  const touch = isTouchDevice();
  return touch ? <TouchHUD /> : <DesktopHUD />;
}

function TouchHUD(): JSX.Element {
  useHUDVersion('topbar');
  const id = mobileHero();
  if (id === undefined) return <DesktopHUD />;
  return <HudContainer className="mobile-hero-hud">
    <div className="mobile-hero-map"><Minimap /></div>
    <HeroItems />
    <MobileHeroControls key={id} id={id} />
  </HudContainer>;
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
