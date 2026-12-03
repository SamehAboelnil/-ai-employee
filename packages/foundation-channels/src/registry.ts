import type { ChannelType } from "@ai-employee/foundation-contracts";
import type { ChannelAdapter, ChannelRegistry } from "./adapter.js";
import {
  EmailChannelAdapter,
  readSmtpConfig,
  resolveEmailMode,
  resolveEmailProvider,
} from "./email.js";
import { PortalChannelAdapter } from "./portal.js";
import {
  readTwilioSmsCredentials,
  resolveSmsMode,
  SmsChannelAdapter,
} from "./sms.js";
import {
  readTwilioWhatsAppCredentials,
  resolveWhatsAppMode,
  resolveWhatsAppProvider,
  WhatsAppChannelAdapter,
} from "./whatsapp.js";

export type CreateChannelRegistryOptions = {
  defaultOfficeId: string;
  /** @deprecated Prefer env-driven SMS_MODE / EMAIL_MODE. Kept for older callers. */
  stub?: boolean;
  /** Override process.env for tests. */
  env?: NodeJS.ProcessEnv;
};

/** Build the M0 channel set: portal + SMS/email/WhatsApp (Twilio/SMTP when configured). */
export function createChannelRegistry(
  opts: CreateChannelRegistryOptions,
): ChannelRegistry {
  const env = opts.env ?? process.env;
  const forceStub = opts.stub === true;

  const smsCreds = readTwilioSmsCredentials(env);
  const smsMode = forceStub ? "stub" : resolveSmsMode(env);

  const emailMode = forceStub ? "stub" : resolveEmailMode(env);
  const smtp = readSmtpConfig(env);
  const emailFrom =
    smtp?.from ??
    env.EMAIL_FROM?.trim() ??
    env.SMTP_FROM?.trim() ??
    "alex@northside.example";

  const waCreds = readTwilioWhatsAppCredentials(env);
  const waMode = forceStub ? "stub" : resolveWhatsAppMode(env);

  return {
    portal: new PortalChannelAdapter(),
    sms: new SmsChannelAdapter({
      defaultOfficeId: opts.defaultOfficeId,
      mode: smsMode,
      accountSid: smsCreds?.accountSid,
      authToken: smsCreds?.authToken,
      from: smsCreds?.from,
    }),
    email: new EmailChannelAdapter({
      defaultOfficeId: opts.defaultOfficeId,
      mode: emailMode,
      provider: resolveEmailProvider(env),
      fromAddress: emailFrom,
      smtpHost: smtp?.host,
      smtpPort: smtp?.port,
      postmarkServerToken: env.POSTMARK_SERVER_TOKEN?.trim(),
      sesRegion: (env.SES_REGION ?? env.AWS_SES_REGION ?? env.AWS_REGION)?.trim(),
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
