/**
 * Rough per-office cost meters for M0 (in-memory).
 * Mirrors `cost_meters` columns (+ messages); DB persistence can wrap later.
 */
export type OfficeCostSnapshot = {
  officeId: string;
  day: string;
  llmTokens: number;
  embedTokens: number;
  messages: number;
  smsSegments: number;
};

export type CostMeter = {
  recordLlmTokens(officeId: string | undefined, tokens: number): void;
  recordEmbedTokens(officeId: string | undefined, tokens: number): void;
  recordMessages(officeId: string | undefined, count?: number): void;
  recordSmsSegments(officeId: string | undefined, segments?: number): void;
  snapshot(officeId: string, day?: string): OfficeCostSnapshot;
  allSnapshots(): OfficeCostSnapshot[];
};

function utcDay(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

type Bucket = {
  llmTokens: number;
  embedTokens: number;
  messages: number;
  smsSegments: number;
};

function emptyBucket(): Bucket {
  return { llmTokens: 0, embedTokens: 0, messages: 0, smsSegments: 0 };
}

export class InMemoryCostMeter implements CostMeter {
  /** key = `${officeId}|${day}` */
  private buckets = new Map<string, Bucket>();

  private bucket(officeId: string, day = utcDay()): Bucket {
    const key = `${officeId}|${day}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = emptyBucket();
      this.buckets.set(key, b);
    }
    return b;
  }

  recordLlmTokens(officeId: string | undefined, tokens: number): void {
    if (!tokens) return;
    this.bucket(officeId ?? "_global").llmTokens += tokens;
  }

  recordEmbedTokens(officeId: string | undefined, tokens: number): void {
    if (!tokens) return;
    this.bucket(officeId ?? "_global").embedTokens += tokens;
  }

  recordMessages(officeId: string | undefined, count = 1): void {
    if (!count) return;
    this.bucket(officeId ?? "_global").messages += count;
  }

  recordSmsSegments(officeId: string | undefined, segments = 1): void {
    if (!segments) return;
    this.bucket(officeId ?? "_global").smsSegments += segments;
  }

  snapshot(officeId: string, day = utcDay()): OfficeCostSnapshot {
    const b = this.buckets.get(`${officeId}|${day}`) ?? emptyBucket();
    return {
      officeId,
      day,
      llmTokens: b.llmTokens,
      embedTokens: b.embedTokens,
      messages: b.messages,
      smsSegments: b.smsSegments,
    };
  }

  allSnapshots(): OfficeCostSnapshot[] {
    const out: OfficeCostSnapshot[] = [];
    for (const [key, b] of this.buckets) {
      const [officeId, day] = key.split("|");
      out.push({
        officeId: officeId ?? "_global",
        day: day ?? utcDay(),
        ...b,
      });
    }
    return out;
  }
}

export const noopCostMeter: CostMeter = {
  recordLlmTokens() {},
  recordEmbedTokens() {},
  recordMessages() {},
  recordSmsSegments() {},
  snapshot(officeId, day) {
    return {
      officeId,
      day: day ?? utcDay(),
      llmTokens: 0,
      embedTokens: 0,
      messages: 0,
      smsSegments: 0,
    };
  },
  allSnapshots() {
    return [];
  },
};
