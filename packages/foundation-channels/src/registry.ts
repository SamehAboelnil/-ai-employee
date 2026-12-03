import type { ChannelType } from "@ai-employee/foundation-contracts";
import type { ChannelAdapter, ChannelRegistry } from "./adapter.js";
import { EmailChannelAdapter } from "./email.js";
import { PortalChannelAdapter } from "./portal.js";
import { SmsChannelAdapter } from "./sms.js";
import {
  readTwilioWhatsAppCredentials,
  resolveWhatsAppMode,
  resolveWhatsAppProvider,
  WhatsAppChannelAdapter,
} from "./whatsapp.js";

export type CreateChannelRegistryOptions = {
  defaultOfficeId: string;
  stub?: boolean;
  /** Override process.env for tests. */
  env?: NodeJS.ProcessEnv;
};

/** Build the M0 channel set: portal + SMS/email stubs + WhatsApp (Twilio when creds set). */
export function createChannelRegistry(
  opts: CreateChannelRegistryOptions,
): ChannelRegistry {
  const env = opts.env ?? process.env;
  const waCreds = readTwilioWhatsAppCredentials(env);
  const waMode = resolveWhatsAppMode(env);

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
      mode: waMode,
      provider: resolveWhatsAppProvider(env),
      accountSid: waCreds?.accountSid,
      authToken: waCreds?.authToken,
      from: waCreds?.from,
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
