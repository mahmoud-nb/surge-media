/**
 * Dimensions des vidéos produites (rendus de D3, définitions du streaming de D4) : fonction pure, partagée par
 * plan.ts et hls.ts (testée par tests/video-processing.test.ts et tests/hls.test.ts).
 */

/** Pair inférieur ou égal (≥ 2) : H.264 en 4:2:0 exige des dimensions paires. */
function even(value: number): number {
  return Math.max(2, value - (value % 2))
}

/**
 * Dimensions d'une sortie : petit côté ramené à `maxShort` au plus (jamais agrandi), proportions gardées,
 * dimensions paires (arrondies vers le bas : jamais plus grandes que la source).
 */
export function fitShortSide(width: number, height: number, maxShort: number): { width: number, height: number } {
  const scale = Math.min(1, maxShort / Math.min(width, height))
  return { width: even(Math.round(width * scale)), height: even(Math.round(height * scale)) }
}
