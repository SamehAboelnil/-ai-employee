import { z } from "zod";

/**
 * PackRegistration — Foundation seam for vertical packs.
 * Vertical packs live under packs/<vertical>/, never in foundation-*.
 * Domain / SOR types stay in the pack; this registry is opaque.
 */
export const PackToolSpecSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  inputSchema: z.record(z.unknown()).optional(),
});
export type PackToolSpec = z.infer<typeof PackToolSpecSchema>;

export const PackRegistrationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  enabled: z.boolean(),
  /** Short hire UI blurb — portal renders this instead of hardcoding vertical copy. */
  description: z.string().optional(),
  /** Suggested job scope text when this pack is selected at hire. */
  defaultJobScope: z.string().optional(),
  /** Domain tools — opaque to Foundation; packs own validation. */
  tools: z.array(PackToolSpecSchema).optional(),
  /** SOR connectors — opaque; vertical owns concrete types. Never send secrets to portal. */
  systemClients: z.record(z.unknown()).optional(),
});
export type PackRegistration = z.infer<typeof PackRegistrationSchema>;

/**
 * Hire-safe pack view for portal / public API.
 * Omits `systemClients` so connector config and future secrets never leave the API.
 */
export const PackHireViewSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  enabled: z.boolean(),
  description: z.string(),
  defaultJobScope: z.string(),
  tools: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
    }),
  ),
});
export type PackHireView = z.infer<typeof PackHireViewSchema>;

export function toPackHireView(pack: PackRegistration): PackHireView {
  return PackHireViewSchema.parse({
    id: pack.id,
    name: pack.name,
    enabled: pack.enabled,
    description: pack.description ?? "",
    defaultJobScope: pack.defaultJobScope ?? "",
    tools: (pack.tools ?? []).map((t) => ({
      name: t.name,
      description: t.description,
    })),
  });
}

/** @deprecated Prefer loadPacks(); kept for callers that expect a const empty list. */
export const EMPTY_PACKS: PackRegistration[] = [];

const registry: PackRegistration[] = [];

/**
 * Register a vertical pack. Idempotent by `id` (last write wins).
 * Foundation never imports packs; apps or pack tests call this.
 */
export function registerPack(pack: PackRegistration): PackRegistration {
  const parsed = PackRegistrationSchema.parse(pack);
  const idx = registry.findIndex((p) => p.id === parsed.id);
  if (idx >= 0) {
    registry[idx] = parsed;
  } else {
    registry.push(parsed);
  }
  return parsed;
}

export function loadPacks(): PackRegistration[] {
  return registry.slice();
}

/** Enabled packs only, as hire-safe views (no systemClients). */
export function listPackHireViews(): PackHireView[] {
  return loadPacks()
    .filter((p) => p.enabled)
    .map(toPackHireView);
}

export function getPack(id: string): PackRegistration | undefined {
  return registry.find((p) => p.id === id);
}

/** Test helper — clear the in-process registry. */
export function resetPackRegistry(): void {
  registry.length = 0;
}
