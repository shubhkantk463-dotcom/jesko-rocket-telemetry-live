/*
 * three.js loader.
 * Order of preference:
 *   1. the vendored three.module.min.js (when it is present)
 *   2. the vendored gzip + base64 build (js/vendor/three-gz.js) - decoded in
 *      the browser with DecompressionStream, so the repo stays small and the
 *      site still runs with no external network
 *   3. the jsDelivr CDN as the last resort
 */
let mod = null;
let lastError = null;

try {
  mod = await import('./vendor/three.module.min.js');
} catch (err) {
  lastError = err;
}

if (!mod) {
  try {
    const { THREE_GZ_B64 } = await import('./vendor/three-gz.js');
    const bin = atob(THREE_GZ_B64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const code = await new Response(stream).text();
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    mod = await import(url);
    URL.revokeObjectURL(url);
  } catch (err) {
    lastError = err;
  }
}

if (!mod) {
  mod = await import('https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js');
}

if (!mod) throw lastError;

export default mod;
export const THREE = mod;
