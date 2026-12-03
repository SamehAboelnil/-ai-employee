import type {
  PmsBalance,
  PmsEnquiry,
  PmsEnquiryStatus,
  PmsNote,
} from "../types.js";
import type {
  PropertyMeCommentRecord,
  PropertyMeJobRecord,
  PropertyMeTaskRecord,
  PropertyMeTenancyBalance,
} from "./types.js";

export function mapTaskToEnquiry(
  task: PropertyMeTaskRecord,
  officeId: string,
  extras?: Partial<PmsEnquiry>,
): PmsEnquiry {
  return {
    id: task.Id,
    officeId,
    subject: task.Summary ?? "(untitled task)",
    body: task.Description ?? "",
    status: mapStatus(task.TaskStatus ?? task.Status),
    intent: extras?.intent ?? "general",
    channel: extras?.channel,
    customerRef: extras?.customerRef ?? task.ContactReference,
    externalRef: `propertyme:task:${task.Id}`,
    createdAt: task.CreatedOn,
  };
}

export function mapJobToEnquiry(
  job: PropertyMeJobRecord,
  officeId: string,
  extras?: Partial<PmsEnquiry>,
): PmsEnquiry {
  return {
    id: job.Id,
    officeId,
    subject: job.Summary ?? "(untitled job)",
    body: job.Description ?? "",
    status: mapStatus(job.Status),
    intent: extras?.intent ?? "maintenance",
    channel: extras?.channel,
    customerRef:
      extras?.customerRef ?? job.TenantReference ?? job.ContactReference,
    externalRef: `propertyme:job:${job.Id}`,
    createdAt: job.CreatedOn,
  };
}

export function mapCommentToNote(
  comment: PropertyMeCommentRecord,
  extras?: Partial<PmsNote>,
): PmsNote {
  return {
    id: comment.Id,
    enquiryId: comment.ParentId,
    body: comment.Comment,
    createdAt: comment.CreatedOn,
    kind: extras?.kind ?? "general",
    estimatedSpendAud: extras?.estimatedSpendAud,
    externalRef: `propertyme:comment:${comment.ParentKind}:${comment.Id}`,
  };
}

export function mapBalanceToPms(
  row: PropertyMeTenancyBalance,
  officeId: string,
  hardshipOverlay?: boolean,
): PmsBalance {
  const amountDueAud = Number(
    row.TotalArrears ?? row.RentArrears ?? 0,
  );
  const daysOverdue = Number(row.DaysInArrears ?? row.ArrearsDays ?? 0);
  const phone = row.NormalisedMobilePhone ?? row.CellPhone;
  const hardshipFromVendor = row.ExcludeArrearsAutomation === true;
  return {
    tenancyRef: row.Id,
    officeId,
    amountDueAud,
    daysOverdue,
    currency: "AUD",
    asOf: new Date().toISOString(),
    hardshipStop: hardshipOverlay ?? hardshipFromVendor,
    customerRef: row.ContactReference ?? row.ContactId,
    contactChannel: phone ? "sms" : row.ContactEmail ? "email" : undefined,
    contactTo: phone ?? row.ContactEmail,
  };
}

function mapStatus(raw: string | undefined): PmsEnquiryStatus {
  if (!raw) return "unknown";
  const s = raw.toLowerCase();
  if (s.includes("close") || s.includes("complete") || s.includes("done")) {
    return "closed";
  }
  if (s.includes("open") || s.includes("new") || s.includes("active")) {
    return "open";
  }
  return "unknown";
}

/** Parse lot id from customerRef forms like `lot:<uuid>` when present. */
export function lotIdFromCustomerRef(
  customerRef: string | undefined,
): string | undefined {
  if (!customerRef) return undefined;
  const m = /^lot:(.+)$/i.exec(customerRef.trim());
  return m?.[1]?.trim() || undefined;
}
