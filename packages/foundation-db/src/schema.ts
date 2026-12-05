/**
 * Foundation schema — office_id isolation everywhere.
 * No vertical domain tables.
 */
import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  integer,
  boolean,
  uniqueIndex,
  index,
  customType,
  primaryKey,
  date,
} from "drizzle-orm/pg-core";

const vector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return "vector(384)";
  },
  toDriver(value: number[]): string {
    return `[${value.join(",")}]`;
  },
  fromDriver(value: string): number[] {
    return value
      .replace(/^\[|\]$/g, "")
      .split(",")
      .filter(Boolean)
      .map(Number);
  },
});

export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const offices = pgTable("offices", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id),
  name: text("name").notNull(),
  status: text("status").notNull().default("active"),
  policyJson: jsonb("policy_json").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  authSubject: text("auth_subject").notNull().unique(),
  email: text("email").notNull(),
  name: text("name").notNull(),
});

export const officeMemberships = pgTable(
  "office_memberships",
  {
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    role: text("role").notNull(), // owner|admin|staff|readonly
  },
  (t) => [primaryKey({ columns: [t.officeId, t.userId] })],
);

export const platformRoles = pgTable(
  "platform_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    role: text("role").notNull(), // platform_admin|support|engineer
  },
  (t) => [primaryKey({ columns: [t.userId, t.role] })],
);

export const employees = pgTable("employees", {
  id: uuid("id").primaryKey().defaultRandom(),
  officeId: uuid("office_id")
    .notNull()
    .references(() => offices.id),
  name: text("name").notNull(),
  avatarUrl: text("avatar_url"),
  jobScopeText: text("job_scope_text").notNull().default(""),
  /** Selected vertical pack id at hire; null = Foundation handbook-only. */
  packId: text("pack_id"),
  status: text("status").notNull().default("active"),
});

export const channelBindings = pgTable("channel_bindings", {
  id: uuid("id").primaryKey().defaultRandom(),
  officeId: uuid("office_id")
    .notNull()
    .references(() => offices.id),
  type: text("type").notNull(),
  provider: text("provider").notNull(),
  externalId: text("external_id"),
  secretsRef: text("secrets_ref"),
  status: text("status").notNull().default("active"),
});

export const knowledgeSources = pgTable("knowledge_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  officeId: uuid("office_id")
    .notNull()
    .references(() => offices.id),
  type: text("type").notNull(),
  configJson: jsonb("config_json").notNull().default({}),
  status: text("status").notNull().default("pending"),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastError: text("last_error"),
});

export const knowledgeDocuments = pgTable("knowledge_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceId: uuid("source_id")
    .notNull()
    .references(() => knowledgeSources.id),
  officeId: uuid("office_id")
    .notNull()
    .references(() => offices.id),
  externalKey: text("external_key").notNull(),
  title: text("title").notNull(),
  url: text("url"),
  revision: text("revision"),
  mirroredS3: text("mirrored_s3"),
});

export const knowledgeChunks = pgTable(
  "knowledge_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => knowledgeDocuments.id),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    ordinal: integer("ordinal").notNull(),
    text: text("text").notNull(),
    anchor: text("anchor"),
    embedding: vector("embedding"),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
  },
  (t) => [index("knowledge_chunks_office_idx").on(t.officeId)],
);

export const cases = pgTable("cases", {
  id: uuid("id").primaryKey().defaultRandom(),
  officeId: uuid("office_id")
    .notNull()
    .references(() => offices.id),
  channel: text("channel").notNull(),
  customerRef: text("customer_ref").notNull(),
  status: text("status").notNull().default("open"),
  takenOverBy: text("taken_over_by"),
  takenOverAt: timestamp("taken_over_at", { withTimezone: true }),
  disclosureShownAt: timestamp("disclosure_shown_at", { withTimezone: true }),
  metaJson: jsonb("meta_json").notNull().default({}),
});

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    direction: text("direction").notNull(), // inbound|outbound
    channel: text("channel").notNull(),
    provider: text("provider"),
    providerMessageId: text("provider_message_id"),
    bodyS3OrText: text("body_s3_or_text").notNull(),
    actor: text("actor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // SQL migration uses NULLS DISTINCT (0005) so portal rows with null provider ids coexist.
    uniqueIndex("messages_dedupe_idx").on(
      t.officeId,
      t.provider,
      t.providerMessageId,
    ),
  ],
);

/** Append-only — no UPDATE/DELETE from app APIs. */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    caseId: uuid("case_id"),
    actor: text("actor").notNull(),
    type: text("type").notNull(),
    payloadJson: jsonb("payload_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("audit_events_office_case_idx").on(t.officeId, t.caseId),
  ],
);

export const activityEvents = pgTable(
  "activity_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    caseId: uuid("case_id").notNull(),
    turnId: uuid("turn_id").notNull(),
    type: text("type").notNull(),
    statusLine: text("status_line"),
    payloadJson: jsonb("payload_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("activity_events_case_idx").on(t.officeId, t.caseId, t.turnId),
  ],
);

export const outbox = pgTable(
  "outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    type: text("type").notNull(),
    payloadJson: jsonb("payload_json").notNull().default({}),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAt: timestamp("next_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("outbox_idempotency_idx").on(t.officeId, t.idempotencyKey),
    // Poll index also in 0004_runtime_indexes.sql (partial WHERE pending).
    index("outbox_pending_poll_idx").on(t.status, t.nextAt),
  ],
);

export const internalTasks = pgTable("internal_tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  officeId: uuid("office_id")
    .notNull()
    .references(() => offices.id),
  caseId: uuid("case_id"),
  title: text("title").notNull(),
  status: text("status").notNull().default("open"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Boss HITL → KB policy drafts. Never knowledge until explicit approve + sync.
 * Memory RuntimeStore keeps an in-process Map; Postgres uses this table.
 */
export const policyDrafts = pgTable(
  "policy_drafts",
  {
    id: uuid("id").primaryKey(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id),
    messageId: text("message_id").notNull(),
    kind: text("kind").notNull().default("kb_article"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    status: text("status").notNull().default("draft"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    approvedBy: text("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    knowledgeSourceId: uuid("knowledge_source_id"),
    rejectedBy: text("rejected_by"),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
  },
  (t) => [
    index("policy_drafts_office_idx").on(t.officeId),
    index("policy_drafts_office_status_idx").on(t.officeId, t.status),
  ],
);

export const costMeters = pgTable(
  "cost_meters",
  {
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    day: date("day").notNull(),
    llmTokens: integer("llm_tokens").notNull().default(0),
    smsSegments: integer("sms_segments").notNull().default(0),
    embedTokens: integer("embed_tokens").notNull().default(0),
    messages: integer("messages").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.officeId, t.day] })],
);

/**
 * Office-bound configurable workflows (named playbooks).
 * Memory RuntimeStore keeps an in-process Map; Postgres uses this table.
 */
export const officeWorkflows = pgTable(
  "office_workflows",
  {
    id: uuid("id").primaryKey(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    name: text("name").notNull(),
    description: text("description"),
    enabled: boolean("enabled").notNull().default(false),
    triggerJson: jsonb("trigger_json").notNull(),
    stepsJson: jsonb("steps_json").notNull(),
    guardrailsJson: jsonb("guardrails_json"),
    bindToPackId: text("bind_to_pack_id"),
    templateKey: text("template_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("office_workflows_office_idx").on(t.officeId),
    index("office_workflows_office_enabled_idx").on(t.officeId, t.enabled),
  ],
);
