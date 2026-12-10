/**
 * The site's own Google and Microsoft apps for "Sign in with Microsoft /
 * Google". The site owner registers each once (EMAIL_MICROSOFT_CLIENT_ID and
 * _SECRET, EMAIL_GOOGLE_CLIENT_ID and _SECRET in the server's environment),
 * so a customer only types their address and signs in: no app to register.
 *
 * A connection made this way is saved with the client id PLATFORM_CLIENT. The
 * site's secret is read from the environment at the moment it is needed
 * (sign-in, token renewal) and is never stored with a workspace, so changing
 * it in the environment is enough. A workspace that registered its own app
 * keeps working as before.
 */

export const PLATFORM_CLIENT = "platform";

export const PLATFORM_OFF_MESSAGE = "Signing in with this provider is not available just now. Please try again later.";

type Env = Record<string, string | undefined>;
type Provider = "google" | "microsoft";

const NAMES: Record<Provider, { id: string; secret: string }> = {
  microsoft: { id: "EMAIL_MICROSOFT_CLIENT_ID", secret: "EMAIL_MICROSOFT_CLIENT_SECRET" },
  google: { id: "EMAIL_GOOGLE_CLIENT_ID", secret: "EMAIL_GOOGLE_CLIENT_SECRET" },
};

export type PlatformApp = { clientId: string; clientSecret: string; tenant: string };

/** The site's app for a provider, or null when either half is missing. Microsoft signs in any account ("common"). */
export function platformApp(provider: Provider, env: Env = process.env): PlatformApp | null {
  const clientId = (env[NAMES[provider].id] ?? "").trim();
  const clientSecret = (env[NAMES[provider].secret] ?? "").trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, tenant: provider === "microsoft" ? "common" : "" };
}

/** Which providers a customer can sign in with by address alone. */
export function platformApps(env: Env = process.env): Record<Provider, boolean> {
  return { microsoft: platformApp("microsoft", env) !== null, google: platformApp("google", env) !== null };
}
