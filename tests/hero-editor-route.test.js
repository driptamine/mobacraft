import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heroRoster } from '../stats/races/heroes.js';
import { findEditorHero, heroEditorId, heroEditorSlug } from '../src/ui/hero-editor-route.js';

test('editor links resolve Mint and Dota heroes from their display names', () => {
  const heroes = heroRoster.filter(hero => hero.available);
  assert.equal(heroEditorSlug('Anime Demon Lord'), 'Anime-Demon-Lord');
  assert.equal(findEditorHero('/editor/Anime-Demon-Lord', heroes)?.name, 'anime_demon_lord');
  assert.equal(findEditorHero('/editor/Skeleton-Archer', heroes)?.name, 'mint_skeleton_archer');
  assert.equal(findEditorHero('/editor/Axe', heroes)?.name, 'axe');
  assert.equal(findEditorHero('/editor/mint_skeleton_archer', heroes)?.name, 'mint_skeleton_archer');
});

test('editor route parsing handles empty and unknown ids', () => {
  assert.equal(heroEditorId('/editor/'), null);
  assert.equal(heroEditorId('/editor/Anime-Demon-Lord/'), 'Anime-Demon-Lord');
  assert.equal(findEditorHero('/editor/unknown', heroRoster), undefined);
  assert.equal(heroEditorId('/editor/%ZZ'), null);
});
