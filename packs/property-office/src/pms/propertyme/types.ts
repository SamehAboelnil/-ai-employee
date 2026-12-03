/**
 * PropertyMe vendor DTOs — pack-local only.
 *
 * Field names mirror PropertyMe OpenAPI PascalCase where we call the live API.
 * Shape guesses that are not confirmed against a live portfolio are marked in
 * docs/assumptions + internal/propertyme-pms-adapter.md.
 */

export type PropertyMeTaskRecord = {
  Id: string;
  Summary?: string;
  Description?: string;
  Status?: string;
  TaskStatus?: string;
  CreatedOn?: string;
  ContactReference?: string;
  LotId?: string;
  ContactId?: string;
};

export type PropertyMeJobRecord = {
  Id: string;
  Summary?: string;
  Description?: string;
  Status?: string;
  CreatedOn?: string;
  LotId?: string;
  TenantReference?: string;
  ContactReference?: string;
  ContactId?: string;
};

export type PropertyMeCommentRecord = {
  Id: string;
  ParentId: string;
  ParentKind: "task" | "job" | "lot";
  Comment: string;
  CreatedOn: string;
};

export type PropertyMeTenancyBalance = {
  Id: string;
  LotId?: string;
  ContactId?: string;
  ContactReference?: string;
  ContactEmail?: string;
  NormalisedMobilePhone?: string;
  CellPhone?: string;
  /** Prefer TotalArrears; fall back to RentArrears (assumption). */
  TotalArrears?: number;
  RentArrears?: number;
  DaysInArrears?: number;
  ArrearsDays?: number;
  /** Read-only signal when present — not a confirmed write path. */
  ExcludeArrearsAutomation?: boolean;
  Notes?: string;
  Label?: string;
  Code?: string;
};

export type PropertyMeCreateTaskInput = {
  Summary: string;
  Description: string;
  LotId?: string;
  ContactId?: string;
};

export type PropertyMeCreateJobInput = {
  LotId: string;
  Summary: string;
  Description: string;
  /** Assumption: Tenant | Owner | Agent — required by AddJobRequest. */
  ReportedContactType: "Tenant" | "Owner" | "Agent";
  /** Assumption: Tenant | Owner | Agent — required by AddJobRequest. */
  Access: "Tenant" | "Owner" | "Agent";
};

export type PropertyMeCreateCommentInput = {
  parentId: string;
  comment: string;
};
