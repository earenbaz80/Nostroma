/** Share of routed experts served by each tier for one finished request. */
export type ExpertShares = { vram: number; pcie: number; cpu: number };

const clamp = (value: number) => Math.max(0, Math.min(1, value));

/**
 * Engine request fields: hit_rate is the share of non-PCIe lookups served from
 * the VRAM cache; pcie_share is the share of all routed experts read over PCIe.
 * Returns null when the engine did not report a hit rate.
 */
export function expertShares(hitRate?: number | null, pcieShare?: number | null): ExpertShares | null {
  if (typeof hitRate !== 'number' || !Number.isFinite(hitRate)) return null;
  const pcie = typeof pcieShare === 'number' && Number.isFinite(pcieShare) ? clamp(pcieShare) : 0;
  const vram = clamp(hitRate) * (1 - pcie);
  return { vram, pcie, cpu: Math.max(0, 1 - vram - pcie) };
}
