import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { selSquads, world } from '../../core/scene.js';
import { clearHeroAbilityTarget, pendingHeroAbility } from '../../input/hero-abilities.js';
import { attackWithMobileHero, canUseMobileHero, centerMobileHero, MOBILE_LAYOUTS, mobileHero, mobileLayout,
  finishMobileCameraSteering, selectMobileHero, setMobileLayout, steerMobileHero, type MobileLayout } from '../../input/mobile-hero.js';
import { clearUnitCommand, stopSelectedTroops } from '../../input/unit-commands.js';
import { HeroAbilities } from './HeroAbilities.jsx';
import './mobile-hero-controls.css';

interface Stick {
  pointer: number;
  timer: number;
  x: number;
  y: number;
  moving: boolean;
  originX: number;
  originY: number;
  world: typeof world;
}

export function MobileHeroControls({ id, shop }: { id: number; shop: ReactNode }) {
  const [layout, setLayout] = useState(mobileLayout);
  const [message, setMessage] = useState('');
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const stick = useRef<Stick | null>(null);
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);
  const stillSelected = (active: Stick) =>
    world === active.world && selSquads.length === 1 && selSquads[0] === id;

  function release(stop: boolean) {
    const active = stick.current;
    if (!active) return;
    stick.current = null;
    setOrigin(null);
    finishMobileCameraSteering();
    window.clearInterval(active.timer);
    setKnob({ x: 0, y: 0 });
    if (stop && active.moving && stillSelected(active)) stopSelectedTroops();
  }

  useEffect(() => {
    const onBlur = () => release(true);
    const onVisibility = () => { if (document.hidden) onBlur(); };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      release(true);
    };
  }, [id]);

  function sendSteering() {
    const active = stick.current;
    if (!active) return;
    if (!stillSelected(active) || !canUseMobileHero() || mobileHero() !== id) { release(true); return; }
    if (Math.hypot(active.x, active.y) < .25) {
      if (active.moving) {
        stopSelectedTroops();
        finishMobileCameraSteering();
      }
      active.moving = false;
      return;
    }
    steerMobileHero(id, active.x, active.y);
    if (!active.moving) centerMobileHero(id, true);
    active.moving = true;
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const active = stick.current;
    if (!active || active.pointer !== event.pointerId) return;
    const radius = 34;
    const x = (event.clientX - active.originX) / radius;
    const y = (event.clientY - active.originY) / radius;
    const scale = Math.max(1, Math.hypot(x, y));
    active.x = x / scale;
    active.y = y / scale;
    setKnob({ x: active.x * radius, y: active.y * radius });
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'touch' || event.button !== 0 || stick.current
      || pendingHeroAbility || !selectMobileHero(id)) return;
    clearHeroAbilityTarget();
    clearUnitCommand();
    setMessage('');
    event.currentTarget.setPointerCapture(event.pointerId);
    setOrigin({ x: event.clientX, y: event.clientY });
    stick.current = {
      pointer: event.pointerId, originX: event.clientX, originY: event.clientY,
      x: 0, y: 0, moving: false, world, timer: window.setInterval(sendSteering, 150),
    };
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId === stick.current?.pointer) release(true);
  }

  const squad = world.get(id, 'squad');
  const soldier = squad?.soldiers.map((soldierId: number | null) =>
    soldierId == null ? null : world.get(soldierId, 'soldier')).find(unit => unit?.hp > 0);

  return <section className="mobile-hero-controls" data-layout={layout} aria-label="Управление героем">
    {soldier?.maxHp > 0 && <meter className="mobile-hero-health" aria-label="Здоровье героя"
      min={0} max={soldier.maxHp} value={Math.ceil(soldier.hp)} />}
    {layout !== 'tap' && <div className="mobile-hero-stick-zone" aria-label="Зона движения"
      data-targeting={!!pendingHeroAbility}
      onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish} />}
    {origin && <div className="mobile-hero-stick" aria-hidden="true" style={{ left: origin.x, top: origin.y }}>
      <span style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
    </div>}
    <div className="mobile-hero-options">
      <select aria-label="Раскладка HUD" value={layout} onChange={event => {
        release(true);
        const next = event.target.value as MobileLayout;
        setMobileLayout(next);
        setLayout(next);
      }}>
        {Object.keys(MOBILE_LAYOUTS).map(value => <option key={value} value={value}>
          {value === 'classic' ? 'Слева' : value === 'mirrored' ? 'Справа' : 'Тапы'}
        </option>)}
      </select>
      <button type="button" onClick={() => { if (selectMobileHero(id)) centerMobileHero(id); }}>К герою</button>
      <button type="button" onClick={() => {
        release(false);
        if (!selectMobileHero(id)) return;
        if (pendingHeroAbility) clearHeroAbilityTarget();
        else stopSelectedTroops();
        setMessage('');
      }}>{pendingHeroAbility ? 'Отмена' : 'Стоп'}</button>
      {shop}
    </div>
    <div className="mobile-hero-actions">
      {message && <span className="mobile-hero-status" role="status">{message}</span>}
      <HeroAbilities mobile onChoose={() => { release(true); setMessage(''); return selectMobileHero(id); }} heroId={id} />
      <button className="mobile-hero-attack" type="button" onClick={() => {
        const attacked = attackWithMobileHero(id);
        release(!attacked);
        setMessage(attacked ? '' : 'Нет врага рядом');
      }}>Удар</button>
    </div>
  </section>;
}
