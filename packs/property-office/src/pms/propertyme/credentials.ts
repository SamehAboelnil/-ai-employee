/**
 * PropertyMe OAuth / API credentials from env.
 * Names stay pack-local — do not add PropertyMe terms under foundation-*.
 */

export type PropertyMeCredentials = {
  /** API base, default https://app.propertyme.com/api */
  baseUrl: string;
  /** Token endpoint, default https://login.propertyme.com/connect/token */
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  /**
   * Preferred long-lived credential when PropertyMe issues a refresh token
   * for the connected agency portfolio (assumption: refresh_token grant).
   */
  refreshToken?: string;
  /**
   * Optional permanent / integrator access token when refresh flow is unavailable.
   * Assumption: some integrator setups hand a long-lived bearer directly.
   */
  accessToken?: string;
  /** OAuth scopes — assumption until live client issuance confirms the set. */
  scope: string;
  /** Default lot for createEnquiry/createJob when caller has no lot id. */
  defaultLotId?: string;
};

export function resolvePropertyMeCredentials(
  env: NodeJS.ProcessEnv = process.env,
  overrides?: Partial<PropertyMeCredentials>,
): PropertyMeCredentials | null {
  const clientId = overrides?.clientId ?? env.PROPERTYME_CLIENT_ID;
  const clientSecret = overrides?.clientSecret ?? env.PROPERTYME_CLIENT_SECRET;
  const refreshToken = overrides?.refreshToken ?? env.PROPERTYME_REFRESH_TOKEN;
  const accessToken = overrides?.accessToken ?? env.PROPERTYME_ACCESS_TOKEN;
  if (!clientId || !clientSecret) return null;
  if (!refreshToken && !accessToken) return null;

  return {
    baseUrl: normalizeBaseUrl(
      overrides?.baseUrl ?? env.PROPERTYME_BASE_URL ?? "https://app.propertyme.com/api",
    ),
    tokenUrl:
      overrides?.tokenUrl ??
      env.PROPERTYME_TOKEN_URL ??
      "https://login.propertyme.com/connect/token",
    clientId,
    clientSecret,
    refreshToken,
    accessToken,
    scope:
      overrides?.scope ??
      env.PROPERTYME_SCOPE ??
      "openid offline_access property:read property:write activity:read activity:write contact:read",
    defaultLotId: overrides?.defaultLotId ?? env.PROPERTYME_DEFAULT_LOT_ID,
  };
}

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}
