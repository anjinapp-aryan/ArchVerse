import { validateLabDefinition } from "./labSchema";
import type { LabDefinition, LabKernel } from "./labTypes";
import { cacheEvictionLabDefinition } from "./definitions/cacheEvictionLab";
import { cachingLabDefinition } from "./definitions/cachingLab";
import { deadlockLabDefinition } from "./definitions/deadlockLab";
import { cacheEvictionKernel } from "./kernels/cacheEvictionKernel";
import { cachingKernel } from "./kernels/cachingKernel";
import { deadlockKernel } from "./kernels/deadlockKernel";

/**
 * Registry of flagship labs. Each entry pairs a validated definition with its
 * deterministic kernel. Agent C registers entries in `LAB_ENTRIES` below.
 */
export interface LabRegistryEntry {
  readonly definition: LabDefinition;
  readonly kernel: LabKernel<unknown, unknown>;
}

function entry<TState, TDetail>(
  definition: unknown,
  kernel: LabKernel<TState, TDetail>
): LabRegistryEntry {
  return {
    definition: validateLabDefinition(definition, kernel as LabKernel),
    kernel: kernel as LabKernel<unknown, unknown>,
  };
}

const LAB_ENTRIES: readonly LabRegistryEntry[] = [
  entry(cachingLabDefinition, cachingKernel),
  entry(cacheEvictionLabDefinition, cacheEvictionKernel),
  entry(deadlockLabDefinition, deadlockKernel),
];

export function listLabs(): readonly LabRegistryEntry[] {
  return LAB_ENTRIES;
}

export function getLab(labId: string): LabRegistryEntry | undefined {
  return LAB_ENTRIES.find((e) => e.definition.id === labId);
}

/** Exposed for tests and registration helpers. */
export const createLabEntry = entry;
