import type { PmsConnector } from "./connector.js";
import {
  createMockPmsConnector,
  createOfficeScopedMockPms,
  type MockPmsSeed,
} from "./mock.js";
import {
  createFixturePropertyMeClient,
  createLivePropertyMeClient,
  createPropertyMePmsConnector,
  resolvePropertyMeCredentials,
  type PropertyMeFixtureSeed,
} from "./propertyme/index.js";

/**
 * Runtime PMS selection for Property Office.
 * - `mock` (default): in-memory MockPmsConnector — local/CI.
 * - `fixture`: PropertyMe-shaped adapter, offline fixture client (no network).
 * - `propertyme`: live PropertyMe HTTP (requires credentials; never default in CI).
 */
export type PmsMode = "mock" | "fixture" | "propertyme";

export function resolvePmsMode(
  env: NodeJS.ProcessEnv = process.env,
): PmsMode {
  const raw = (env.PMS_MODE ?? "mock").toLowerCase().trim();
  if (raw === "fixture" || raw === "propertyme") return raw;
  return "mock";
}

export type CreatePmsConnectorOptions = {
  officeId: string;
  mode?: PmsMode;
  env?: NodeJS.ProcessEnv;
  mockSeed?: MockPmsSeed;
  fixtureSeed?: PropertyMeFixtureSeed;
  /** Injected fetch for live mode tests (never used in fixture/mock). */
  fetchImpl?: typeof fetch;
};

/**
 * Build the pack-local {@link PmsConnector} for an office from `PMS_MODE`.
 * Default/CI stays on MockPmsConnector.
 */
export function createPmsConnector(
  options: CreatePmsConnectorOptions,
): PmsConnector {
  const env = options.env ?? process.env;
  const mode = options.mode ?? resolvePmsMode(env);

  if (mode === "mock") {
    if (options.mockSeed) return createMockPmsConnector(options.mockSeed);
    return createOfficeScopedMockPms(options.officeId);
  }

  if (mode === "fixture") {
    const client = createFixturePropertyMeClient(options.fixtureSeed);
    return createPropertyMePmsConnector(client, {
      officeId: options.officeId,
      defaultLotId:
        options.fixtureSeed?.defaultLotId ??
        env.PROPERTYME_DEFAULT_LOT_ID ??
        client.defaultLotId,
    });
  }

  // mode === "propertyme"
  const creds = resolvePropertyMeCredentials(env);
  if (!creds) {
    throw new Error(
      "PMS_MODE=propertyme requires PROPERTYME_CLIENT_ID, PROPERTYME_CLIENT_SECRET, and PROPERTYME_REFRESH_TOKEN or PROPERTYME_ACCESS_TOKEN",
    );
  }
  const client = createLivePropertyMeClient(creds, options.fetchImpl);
  return createPropertyMePmsConnector(client, {
    officeId: options.officeId,
    defaultLotId: creds.defaultLotId,
  });
}
