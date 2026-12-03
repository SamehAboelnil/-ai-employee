import { z } from "zod";

/**
 * PackRegistration stub — loads zero packs in M0.
 * Vertical packs live under packs/<vertical>/ later, never in foundation-*.
 */
export const PackRegistrationSchema = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.literal(false),
});
export type PackRegistration = z.infer<typeof PackRegistrationSchema>;

export const EMPTY_PACKS: PackRegistration[] = [];

export function loadPacks(): PackRegistration[] {
  return EMPTY_PACKS;
}
