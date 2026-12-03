/**
 * Optional bridge to Foundation ToolBus tools for outbound enqueue.
 * Pack must not depend on foundation-agent/db — callers inject an invoker
 * when ToolBus `send_channel` (and friends) are available.
 */

export type FoundationToolInvoker = {
  invoke(name: string, input: Record<string, unknown>): Promise<unknown>;
};

export type SoftCollectOutboundRequest = {
  officeId: string;
  /** Required by Foundation `send_channel` schema when used. */
  caseId: string;
  body: string;
  channel?: "whatsapp" | "sms" | "email" | "portal";
  /** When true, also open an internal human task (hardship / pending). */
  escalate?: boolean;
  escalateReason?: string;
  taskTitle?: string;
};

export type SoftCollectOutboundResult = {
  enqueued: boolean;
  via: "send_channel" | "unavailable";
  sendResult?: unknown;
  escalateResult?: unknown;
  taskResult?: unknown;
  reason?: string;
};

/**
 * Prefer Foundation `send_channel` when an invoker is provided.
 * Never imports ToolBus — keeps Property out of foundation packages.
 */
export async function enqueueSoftCollectOutbound(
  invoker: FoundationToolInvoker | undefined,
  request: SoftCollectOutboundRequest,
): Promise<SoftCollectOutboundResult> {
  if (!invoker) {
    return {
      enqueued: false,
      via: "unavailable",
      reason: "foundation_send_channel_unavailable",
    };
  }

  const sendResult = await invoker.invoke("send_channel", {
    officeId: request.officeId,
    caseId: request.caseId,
    body: request.body,
    channel: request.channel,
  });

  let escalateResult: unknown;
  let taskResult: unknown;
  if (request.escalate) {
    escalateResult = await invoker.invoke("escalate_human", {
      officeId: request.officeId,
      caseId: request.caseId,
      reason: request.escalateReason ?? "arrears_hardship_stop",
    });
    if (request.taskTitle) {
      taskResult = await invoker.invoke("create_internal_task", {
        officeId: request.officeId,
        caseId: request.caseId,
        title: request.taskTitle,
      });
    }
  }

  return {
    enqueued: true,
    via: "send_channel",
    sendResult,
    escalateResult,
    taskResult,
  };
}
