/**
 * Rough per-office cost meters.
 * Memory mode: in-process. Postgres mode: write-through to `cost_meters`
 * (soft warn only — no hard turn-blocking caps in this pass).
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

/** Soft warn callback when daily LLM tokens cross a threshold (no hard block). */
export type CostMeterSoftWarn = (snap: OfficeCostSnapshot) => void;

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

export type PostgresCostMeterDeps = {
  /**
   * Fire-and-forget UPSERT into `cost_meters`.
   * Host supplies SQL so foundation-trust stays free of DB drivers.
   */
  upsert: (snap: OfficeCostSnapshot) => Promise<void>;
  /** Load existing rows for hydrate (optional). */
  loadAll?: () => Promise<OfficeCostSnapshot[]>;
  /** Soft warn when llmTokens ≥ threshold for the day (default 200_000). */
  softWarnLlmTokens?: number;
  onSoftWarn?: CostMeterSoftWarn;
};

/**
 * Write-through cost meter: in-memory for sync reads + durable UPSERT when
 * Postgres is on. Soft warn only — never blocks turns.
 */
export class PostgresCostMeter implements CostMeter {
  private memory = new InMemoryCostMeter();
  private warned = new Set<string>();
  private softWarnLlmTokens: number;
  private onSoftWarn?: CostMeterSoftWarn;
  private upsert: (snap: OfficeCostSnapshot) => Promise<void>;

  constructor(deps: PostgresCostMeterDeps) {
    this.upsert = deps.upsert;
    this.softWarnLlmTokens = deps.softWarnLlmTokens ?? 200_000;
    this.onSoftWarn = deps.onSoftWarn;
  }

  async hydrate(): Promise<void> {
    // Optional: host may call loadAll via constructor path; keep no-op here
    // unless loadAll was provided at construct time through a later call.
  }

  async hydrateFrom(rows: OfficeCostSnapshot[]): Promise<void> {
    for (const row of rows) {
      if (row.llmTokens) {
        this.memory.recordLlmTokens(row.officeId, row.llmTokens);
      }
      if (row.embedTokens) {
        this.memory.recordEmbedTokens(row.officeId, row.embedTokens);
      }
      if (row.messages) {
        this.memory.recordMessages(row.officeId, row.messages);
      }
      if (row.smsSegments) {
        this.memory.recordSmsSegments(row.officeId, row.smsSegments);
      }
    }
  }

  private persist(officeId: string): void {
    const snap = this.memory.snapshot(officeId);
    void this.upsert(snap).catch(() => {
      // Soft fail — meters are best-effort; never block the turn.
    });
    this.maybeWarn(snap);
  }

  private maybeWarn(snap: OfficeCostSnapshot): void {
    if (!this.onSoftWarn) return;
    if (snap.llmTokens < this.softWarnLlmTokens) return;
    const key = `${snap.officeId}|${snap.day}`;
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.onSoftWarn(snap);
  }

  recordLlmTokens(officeId: string | undefined, tokens: number): void {
    this.memory.recordLlmTokens(officeId, tokens);
    if (officeId) this.persist(officeId);
  }

  recordEmbedTokens(officeId: string | undefined, tokens: number): void {
    this.memory.recordEmbedTokens(officeId, tokens);
    if (officeId) this.persist(officeId);
  }

  recordMessages(officeId: string | undefined, count = 1): void {
    this.memory.recordMessages(officeId, count);
    if (officeId) this.persist(officeId);
  }

  recordSmsSegments(officeId: string | undefined, segments = 1): void {
    this.memory.recordSmsSegments(officeId, segments);
    if (officeId) this.persist(officeId);
  }

  snapshot(officeId: string, day?: string): OfficeCostSnapshot {
    return this.memory.snapshot(officeId, day);
  }

  allSnapshots(): OfficeCostSnapshot[] {
    return this.memory.allSnapshots();
  }
}
