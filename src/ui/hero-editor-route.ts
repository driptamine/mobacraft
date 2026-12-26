export interface EditorRouteHero {
  name: string;
  title: string;
}

export function heroEditorSlug(title: string): string {
  return title.trim().split(/[^a-z0-9]+/i).filter(Boolean)
    .map(part => part[0].toUpperCase() + part.slice(1).toLowerCase()).join('-');
}

export function heroEditorId(pathname: string): string | null {
  const match = /^\/editor(?:\/([^/]+))?\/?$/i.exec(pathname);
  if (!match?.[1]) return null;
  try { return decodeURIComponent(match[1]); } catch { return null; }
}

export function findEditorHero<T extends EditorRouteHero>(pathname: string, heroes: T[]): T | undefined {
  const id = heroEditorId(pathname)?.toLowerCase().replace(/_/g, '-');
  return id ? heroes.find(hero => heroEditorSlug(hero.title).toLowerCase() === id
    || hero.name.replace(/_/g, '-').toLowerCase() === id) : undefined;
}
