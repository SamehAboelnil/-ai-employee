/**
 * Env / Secrets Manager naming conventions (Foundation M0).
 *
 * Local Compose: plain `.env` / process.env.
 * AWS: same logical names as Secrets Manager secret *string keys*
 * (or JSON fields inside one secret per office). Never embed secrets in
 * Case JSON, prompts, or audit payloads.
 */

export const AWS_DEFAULT_REGION = "ap-southeast-2";

/** Canonical env names — keep in sync with `.env.example` + docs/trust-plane.md. */
export const SECRET_ENV_NAMES = {
  databaseUrl: "DATABASE_URL",
  webhookHmac: "WEBHOOK_SECRET",
  twilioAuthToken: "TWILIO_AUTH_TOKEN",
  twilioAccountSid: "TWILIO_ACCOUNT_SID",
  twilioSmsFrom: "TWILIO_SMS_FROM",
  twilioWhatsAppFrom: "TWILIO_WHATSAPP_FROM",
  twilioWebhookSecret: "TWILIO_WEBHOOK_SECRET",
  postmarkServerToken: "POSTMARK_SERVER_TOKEN",
  postmarkWebhookSecret: "POSTMARK_WEBHOOK_SECRET",
  publicWebhookBaseUrl: "PUBLIC_WEBHOOK_BASE_URL",
  anthropicApiKey: "ANTHROPIC_API_KEY",
  awsRegion: "AWS_REGION",
  bedrockRegion: "BEDROCK_REGION",
  s3AccessKey: "S3_ACCESS_KEY",
  s3SecretKey: "S3_SECRET_KEY",
  confluenceBaseUrl: "CONFLUENCE_BASE_URL",
  confluenceEmail: "CONFLUENCE_EMAIL",
  confluenceApiToken: "CONFLUENCE_API_TOKEN",
  googleServiceAccountEmail: "GOOGLE_SERVICE_ACCOUNT_EMAIL",
  googleServiceAccountPrivateKey: "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY",
  googleServiceAccountJson: "GOOGLE_SERVICE_ACCOUNT_JSON",
  googleOauthClientId: "GOOGLE_OAUTH_CLIENT_ID",
  googleOauthClientSecret: "GOOGLE_OAUTH_CLIENT_SECRET",
  googleOauthRefreshToken: "GOOGLE_OAUTH_REFRESH_TOKEN",
  /** Local signed-dev HMAC (optional when DEV_AUTH=1). */
  devAuthSecret: "DEV_AUTH_SECRET",
  clerkSecretKey: "CLERK_SECRET_KEY",
  auth0Domain: "AUTH0_DOMAIN",
  auth0Audience: "AUTH0_AUDIENCE",
} as const;

export type SecretEnvName =
  (typeof SECRET_ENV_NAMES)[keyof typeof SECRET_ENV_NAMES];

/**
 * Read a secret from the local env plane.
 * Staging/prod should inject the same names from Secrets Manager / SSM —
 * this helper never talks to AWS (keeps Compose offline).
 */
export function readSecretEnv(
  name: SecretEnvName | string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const v = env[name];
  if (v === undefined || v === "") return undefined;
  return v;
}

/** Suggested Secrets Manager path prefixes (document-only helper). */
export const SECRETS_MANAGER_PREFIXES = {
  shared: "ai-employee/shared/",
  office: (officeId: string) => `ai-employee/office/${officeId}/`,
} as const;
