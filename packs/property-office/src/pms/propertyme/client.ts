import type {
  PropertyMeCommentRecord,
  PropertyMeCreateCommentInput,
  PropertyMeCreateJobInput,
  PropertyMeCreateTaskInput,
  PropertyMeJobRecord,
  PropertyMeTaskRecord,
  PropertyMeTenancyBalance,
} from "./types.js";

/**
 * Thin PropertyMe HTTP surface used by {@link PropertyMePmsConnector}.
 * Fixture and live clients both implement this — fixture never opens a socket.
 */
export interface PropertyMeApiClient {
  readonly mode: "fixture" | "live";

  createTask(input: PropertyMeCreateTaskInput): Promise<PropertyMeTaskRecord>;
  getTask(id: string): Promise<PropertyMeTaskRecord | null>;

  createJob(input: PropertyMeCreateJobInput): Promise<PropertyMeJobRecord>;
  getJob(id: string): Promise<PropertyMeJobRecord | null>;

  createTaskComment(
    input: PropertyMeCreateCommentInput,
  ): Promise<PropertyMeCommentRecord>;
  createJobComment(
    input: PropertyMeCreateCommentInput,
  ): Promise<PropertyMeCommentRecord>;
  createLotComment(
    input: PropertyMeCreateCommentInput,
  ): Promise<PropertyMeCommentRecord>;

  getTenancyBalance(id: string): Promise<PropertyMeTenancyBalance | null>;
}
