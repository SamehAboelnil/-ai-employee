import { z } from "zod";

export const OfficeIdSchema = z.string().uuid();
export const TenantIdSchema = z.string().uuid();
export const CaseIdSchema = z.string().uuid();
export const EmployeeIdSchema = z.string().uuid();
export const UserIdSchema = z.string().uuid();
export const TurnIdSchema = z.string().uuid();

export type OfficeId = z.infer<typeof OfficeIdSchema>;
export type TenantId = z.infer<typeof TenantIdSchema>;
export type CaseId = z.infer<typeof CaseIdSchema>;
export type EmployeeId = z.infer<typeof EmployeeIdSchema>;
export type UserId = z.infer<typeof UserIdSchema>;
export type TurnId = z.infer<typeof TurnIdSchema>;
