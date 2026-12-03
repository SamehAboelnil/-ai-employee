import type { Citation } from "@ai-employee/foundation-contracts";

export interface Retriever {
  search(
    officeId: string,
    query: string,
    opts?: { k?: number },
  ): Promise<Citation[]>;
}

export interface KnowledgeSourceDriver {
  type: "upload" | "url" | "confluence" | "google_drive";
  sync(sourceId: string): Promise<{
    sourceId: string;
    documents: number;
    chunks: number;
    status: "healthy" | "failed";
    error?: string;
    syncedAt: string;
  }>;
}
