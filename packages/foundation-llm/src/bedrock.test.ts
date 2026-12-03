import { describe, expect, it, vi } from "vitest";
import { BedrockLlmGateway } from "./bedrock.js";
import type { LlmConfig } from "./config.js";

const config: LlmConfig = {
  mode: "bedrock",
  region: "ap-southeast-2",
  chatModelId: "anthropic.claude-3-5-sonnet-20241022-v2:0",
  embedModelId: "amazon.titan-embed-text-v2:0",
  allowNonAuFallback: false,
  defaultMaxTokens: 1024,
};

function mockClient(sendImpl: (command: unknown) => Promise<unknown>) {
  return {
    send: vi.fn(async (command: unknown) => sendImpl(command)),
  } as never;
}

describe("BedrockLlmGateway native tool_use", () => {
  it("advertises supportsNativeTools", () => {
    const gw = new BedrockLlmGateway({
      config,
      client: mockClient(async () => ({})),
    });
    expect(gw.supportsNativeTools).toBe(true);
  });

  it("passes toolConfig and parses toolUse content blocks", async () => {
    const send = vi.fn(async (command: { input?: Record<string, unknown> }) => {
      expect(command.input?.toolConfig).toEqual(
        expect.objectContaining({
          tools: [
            expect.objectContaining({
              toolSpec: expect.objectContaining({
                name: "enquiry_intake",
                description: "Log an enquiry",
              }),
            }),
          ],
          toolChoice: { auto: {} },
        }),
      );
      return {
        stopReason: "tool_use",
        usage: { inputTokens: 12, outputTokens: 8 },
        output: {
          message: {
            role: "assistant",
            content: [
              { text: "Calling enquiry intake." },
              {
                toolUse: {
                  toolUseId: "tu-1",
                  name: "enquiry_intake",
                  input: {
                    officeId: "11111111-1111-4111-8111-111111111111",
                    subject: "Leak",
                    body: "Please log leaking tap",
                  },
                },
              },
            ],
          },
        },
      };
    });

    const gw = new BedrockLlmGateway({
      config,
      client: { send } as never,
    });

    const res = await gw.complete({
      messages: [
        { role: "system", content: "Select a tool if needed." },
        { role: "user", content: "Please log leaking tap" },
      ],
      tools: [
        {
          name: "enquiry_intake",
          description: "Log an enquiry",
          inputSchema: {
            type: "object",
            properties: {
              officeId: { type: "string" },
              subject: { type: "string" },
              body: { type: "string" },
            },
          },
        },
      ],
      toolChoice: "auto",
    });

    expect(res.stopReason).toBe("tool_use");
    expect(res.content).toContain("Calling enquiry intake");
    expect(res.toolCalls).toEqual([
      {
        id: "tu-1",
        name: "enquiry_intake",
        input: {
          officeId: "11111111-1111-4111-8111-111111111111",
          subject: "Leak",
          body: "Please log leaking tap",
        },
      },
    ]);
    expect(res.inputTokens).toBe(12);
    expect(res.outputTokens).toBe(8);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("omits toolConfig when tools are absent and returns text only", async () => {
    const send = vi.fn(async (command: { input?: Record<string, unknown> }) => {
      expect(command.input?.toolConfig).toBeUndefined();
      return {
        stopReason: "end_turn",
        usage: { inputTokens: 5, outputTokens: 3 },
        output: {
          message: {
            role: "assistant",
            content: [{ text: "Hello from Bedrock" }],
          },
        },
      };
    });

    const gw = new BedrockLlmGateway({
      config,
      client: { send } as never,
    });

    const res = await gw.complete({
      messages: [{ role: "user", content: "Hi" }],
    });

    expect(res.content).toBe("Hello from Bedrock");
    expect(res.toolCalls).toBeUndefined();
    expect(res.stopReason).toBe("end_turn");
  });

  it("uses permissive JSON schema when tool inputSchema is omitted", async () => {
    const send = vi.fn(async (command: { input?: Record<string, unknown> }) => {
      const toolConfig = command.input?.toolConfig as {
        tools: Array<{ toolSpec: { inputSchema: { json: unknown } } }>;
        toolChoice: unknown;
      };
      expect(toolConfig.tools[0]?.toolSpec.inputSchema.json).toEqual({
        type: "object",
        properties: {},
        additionalProperties: true,
      });
      expect(toolConfig.toolChoice).toEqual({ any: {} });
      return {
        stopReason: "end_turn",
        usage: { inputTokens: 1, outputTokens: 1 },
        output: { message: { role: "assistant", content: [{ text: "ok" }] } },
      };
    });

    const gw = new BedrockLlmGateway({
      config,
      client: { send } as never,
    });

    await gw.complete({
      messages: [{ role: "user", content: "x" }],
      tools: [{ name: "demo", description: "Demo tool" }],
      toolChoice: "any",
    });
  });
});
