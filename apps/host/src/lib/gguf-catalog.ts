/**
 * Filter and order of the curated Recommended GGUF list (GgufModels.tsx).
 *
 * The list can be filtered by one tag and sorted by catalog order, by file size, or by fit on this PC.
 * The fit figure is the memory this PC can give a generic model: the RAM without the room the system
 * keeps (SYSTEM_ROOM_GB of shared/memory-budget.mjs) plus the graphics memory of the largest usable
 * card (the cardRoomGb rule: a UMA chip counts only its own carve-out). The model files' total size
 * plus a fixed CONTEXT_ROOM_GB (1 GiB) for the context and the runtime buffers is compared with that
 * memory; the vision projector is not estimated, and without a RAM figure no fit is claimed.
 */
import { cardRoomGb } from './native-fit';
import { SYSTEM_ROOM_GB } from '../../shared/memory-budget.mjs';

/** Room kept for the context and the runtime buffers, in GiB, when judging whether a model fits. */
export const CONTEXT_ROOM_GB = 1;

export type CatalogOrder = 'catalog' | 'fit' | 'size';

export interface CatalogHardware {
  ram_gb?: number | null;
  gpus?: readonly { vram_gb?: number | null; usable?: boolean; uma?: boolean; dedicated_gb?: number | null }[] | null;
}

/** Memory in GiB this PC can give a generic GGUF model, or null when the hardware report has no RAM figure. */
export function ggufMemoryGb(hardware: CatalogHardware | null | undefined): number | null {
  const ram = Number(hardware?.ram_gb);
  if (!Number.isFinite(ram) || ram <= 0) return null;
  const cards = (hardware?.gpus ?? []).filter(gpu => gpu.usable !== false)
    .map(gpu => ({ vram_gb: Number(gpu.vram_gb) || 0, uma: gpu.uma === true, dedicated_gb: Number(gpu.dedicated_gb) || 0 }));
  return Math.max(0, ram - SYSTEM_ROOM_GB) + cardRoomGb(cards);
}

/** Whether the model files and the context room fit that memory; null when it is not known (no claim is shown). */
export function ggufFits(totalBytes: number | null | undefined, memoryGb: number | null): boolean | null {
  if (memoryGb === null) return null;
  return (Number(totalBytes) || 0) / 2 ** 30 + CONTEXT_ROOM_GB <= memoryGb;
}

/** Every tag of the catalog once, sorted, for the tag selector. */
export function catalogTags(entries: readonly { tags?: readonly string[] }[]): string[] {
  return [...new Set(entries.flatMap(entry => entry.tags ?? []))].sort();
}

/** Filter by one tag ('' = all) and sort the list: catalog order, smallest file set first, or fitting models first (catalog order inside each group). */
export function orderCatalog<T extends { total_bytes?: number; tags?: readonly string[] }>(
  entries: readonly T[], order: CatalogOrder, memoryGb: number | null, tag = '',
): T[] {
  const list = entries.filter(entry => !tag || (entry.tags ?? []).includes(tag));
  if (order === 'size') return [...list].sort((a, b) => (Number(a.total_bytes) || 0) - (Number(b.total_bytes) || 0));
  if (order === 'fit' && memoryGb !== null)
    return [...list].sort((a, b) => Number(ggufFits(b.total_bytes, memoryGb)) - Number(ggufFits(a.total_bytes, memoryGb)));
  return list;
}
