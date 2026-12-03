import type { ChannelType } from "@ai-employee/foundation-contracts";
import type { ChannelAdapter, ChannelRegistry } from "./adapter.js";
import { EmailChannelAdapter } from "./email.js";
import { PortalChannelAdapter } from "./portal.js";
import { SmsChannelAdapter } from "./sms.js";
import { WhatsAppChannelAdapter } from "./whatsapp.js";

export type CreateChannelRegistryOptions = {
  defaultOfficeId: string;
  stub?: boolean;
};

/** Build the M0 channel set: portal + SMS/email stubs + WA spike. */
export function createChannelRegistry(
  opts: CreateChannelRegistryOptions,
): ChannelRegistry {
  return {
    portal: new PortalChannelAdapter(),
    sms: new SmsChannelAdapter({
      defaultOfficeId: opts.defaultOfficeId,
      stub: opts.stub ?? true,
    }),
    email: new EmailChannelAdapter({
      defaultOfficeId: opts.defaultOfficeId,
      stub: opts.stub ?? true,
    }),
    whatsapp: new WhatsAppChannelAdapter({
      defaultOfficeId: opts.defaultOfficeId,
      // Spike: always stub until WHATSAPP_* credentials are intentionally wired.
      mode: "stub",
      provider: "twilio-whatsapp",
    }),
  };
}

export function adapterForProvider(
  registry: ChannelRegistry,
  provider: string,
): ChannelAdapter | undefined {
  const normalized = provider.toLowerCase();
  const byProvider = Object.values(registry).find(
    (a) => a && a.provider.toLowerCase() === normalized,
  );
  if (byProvider) return byProvider;
  return registry[normalized as ChannelType];
}
