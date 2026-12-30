/**
 * Preloaded by scripts/dev.mjs (only `npm run dev`). Next 15 dev re-reads every folder of app/ on
 * EACH request to match the route (next/dist/server/route-matcher-managers/dev-route-matcher-manager.js,
 * marked TODO upstream). With ~1,300 route folders that costs ~450 ms per request on this machine.
 *
 * This keeps the result of each folder scan in memory and reads again only after something changes
 * inside that folder (recursive fs.watch). New, renamed or deleted routes still show up: any change
 * invalidates the cache. If watching is not possible, it falls back to Next's normal behaviour.
 */
'use strict';

const fs = require('fs');

function patch() {
  let mod;
  try {
    // eslint-disable-next-line security/detect-non-literal-require -- resolved from a fixed Next module id
    mod = require(
      require.resolve('next/dist/server/route-matcher-providers/dev/helpers/file-reader/default-file-reader.js', {
        paths: [process.cwd()],
      })
    );
  } catch {
    return; // Next layout changed: keep the default behaviour.
  }
  const proto = mod && mod.DefaultFileReader && mod.DefaultFileReader.prototype;
  if (!proto || proto.__routeScanCache) return;
  const originalRead = proto.read;

  const generations = new Map(); // dir -> number, bumped on every change inside it
  const watchers = new Map(); // dir -> fs.FSWatcher | null (null = cannot watch)
  const cacheByReader = new WeakMap(); // reader -> Map(dir -> { generation, result })

  function watch(dir) {
    if (watchers.has(dir)) return watchers.get(dir) !== null;
    try {
      const w = fs.watch(dir, { recursive: true }, () => generations.set(dir, (generations.get(dir) || 0) + 1));
      w.on('error', () => {
        watchers.set(dir, null);
        generations.set(dir, (generations.get(dir) || 0) + 1);
      });
      w.unref();
      watchers.set(dir, w);
      generations.set(dir, 0);
      return true;
    } catch {
      watchers.set(dir, null);
      return false;
    }
  }

  proto.read = function read(dir) {
    if (!watch(dir)) return originalRead.call(this, dir);
    let cache = cacheByReader.get(this);
    if (!cache) {
      cache = new Map();
      cacheByReader.set(this, cache);
    }
    const generation = generations.get(dir);
    const hit = cache.get(dir);
    if (hit && hit.generation === generation) return hit.result;
    const result = originalRead.call(this, dir);
    cache.set(dir, { generation, result });
    // A failed read must not stay cached.
    Promise.resolve(result).catch(() => cache.delete(dir));
    return result;
  };
  proto.__routeScanCache = true;
}

patch();
