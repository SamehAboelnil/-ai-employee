import type { Citation, SyncReport } from "@ai-employee/foundation-contracts";

export interface Retriever {
  search(
    officeId: string,
    query: string,
    opts?: { k?: number },
  ): Promise<Citation[]>;
}

export interface KnowledgeSourceDriver {
  type: "upload" | "url" | "confluence" | "google_drive";
  sync(sourceId: string): Promise<SyncReport>;
}
