import type { CostMeter } from "@ai-employee/foundation-trust";
import { AnthropicFallbackGateway } from "./anthropic-fallback.js";
import { BedrockLlmGateway } from "./bedrock.js";
import { loadLlmConfig, type LlmConfig } from "./config.js";
import type { LlmGateway } from "./gateway.js";
import {
  InMemoryTokenMeter,
  tokenMeterFromCost,
  type TokenMeter,
} from "./meter.js";
import { MockLlmGateway } from "./mock.js";

export type CreateLlmGatewayOptions = {
  env?: NodeJS.ProcessEnv;
  config?: LlmConfig;
  meter?: TokenMeter;
  /** When set (and meter omitted), bridge TrustPlane cost meter → TokenMeter. */
  costMeter?: CostMeter;
  officeId?: string;
};

/**
 * Resolve LlmGateway:
 * - mock (default) — local/CI
 * - bedrock — Claude via Bedrock ap-southeast-2
 * - anthropic — only if LLM_ALLOW_NON_AU_FALLBACK=true
 *
 * If bedrock is requested but the SDK client cannot be constructed, falls back to mock.
 */
export function createLlmGateway(
  opts: CreateLlmGatewayOptions = {},
): LlmGateway {
  const config = opts.config ?? loadLlmConfig(opts.env ?? process.env);
  const meter =
    opts.meter ??
    (opts.costMeter
      ? tokenMeterFromCost(opts.costMeter)
      : new InMemoryTokenMeter());
  const officeId = opts.officeId;

  if (config.mode === "anthropic") {
    if (!config.allowNonAuFallback) {
      console.warn(
        "LLM_MODE=anthropic ignored — set LLM_ALLOW_NON_AU_FALLBACK=true to enable non-AU fallback; using mock",
      );
      return new MockLlmGateway({ meter, officeId });
    }
    return new AnthropicFallbackGateway({ config, meter, officeId });
  }

  if (config.mode === "bedrock") {
    try {
      return new BedrockLlmGateway({ config, meter, officeId });
    } catch (err) {
      console.warn(
        "Bedrock LlmGateway init failed — falling back to mock:",
        err instanceof Error ? err.message : err,
      );
      return new MockLlmGateway({ meter, officeId });
    }
  }

  return new MockLlmGateway({ meter, officeId });
}
