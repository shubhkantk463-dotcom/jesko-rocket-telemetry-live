/*
 * three.js loader.
 * Prefers the vendored copy (works offline); falls back to the jsDelivr CDN
 * so the repository stays small and still runs anywhere.
 */
let mod = null;
let lastError = null;

try {
  mod = await import('./vendor/three.module.min.js');
} catch (err) {
  lastError = err;
}

if (!mod) {
  mod = await import('https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js');
}

if (!mod) throw lastError;

export default mod;
export const THREE = mod;
