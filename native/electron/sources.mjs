/** Pure helper for the desktop shell. A remembered screen is reused for this process. */
export function rememberedSource(sources, rememberedId) {
  if (!rememberedId) return null;
  return sources.find((source) => source.id === rememberedId) ?? null;
}

/**
 * One screen needs no extra list. Several screens are asked once, then remembered.
 * Returns ask: true only when the person still has to choose.
 */
export function chooseInitial(sources, rememberedId) {
  const remembered = rememberedSource(sources, rememberedId);
  if (remembered) return { source: remembered, ask: false };
  if (sources.length === 1) return { source: sources[0], ask: false };
  return { source: null, ask: sources.length > 1 };
}
