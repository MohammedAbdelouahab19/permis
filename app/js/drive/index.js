/* Entry point of the driving section (loaded with import() from app.js). */
import { World } from './engine.js?v=30';
import { LEVELS } from './maneuvers.js?v=30';

export async function start(stage, opts) {
  let level = LEVELS[opts.id];
  if (opts.id === 'city') level = (await import('./city.js?v=30')).makeCity(opts);
  if (!level) throw new Error('unknown level ' + opts.id);
  const world = new World(stage, { ...opts, level });
  if (location.search.includes('debug')) window.__drv = world;   // for testing only
  return world;
}
