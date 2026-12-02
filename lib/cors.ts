// Origin validation for /api routes. Kept free of Node/Next imports so it runs
// in proxy.ts and can be unit tested directly.

export const PUBLIC_API_PATHS = ["/api/openapi.json", "/api/docs/swagger.json"];

const SAFE_METHODS = new Set(["GET", "HEAD"]);

export const CORS_HEADERS = {
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-RKP-Token",
  "Access-Control-Max-Age": "600",
};

function normalizeOrigin(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Origins allowed besides the app's own: ALLOWED_ORIGINS plus Vercel's deployment hosts. */
export function configuredOrigins(env: Record<string, string | undefined>): Set<string> {
  const origins = new Set<string>();
  for (const entry of (env.ALLOWED_ORIGINS ?? "").split(",")) {
    const origin = entry.trim() && normalizeOrigin(entry);
    if (origin) origins.add(origin);
  }
  for (const host of [env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL]) {
    if (host) origins.add(`https://${host}`);
  }
  return origins;
}

export type CorsDecision =
  | { action: "pass"; allowOrigin: string | null }
  | { action: "preflight"; allowOrigin: string }
  | { action: "reject"; reason: string };

/**
 * selfOrigin is the origin the request was addressed to. Requests without an
 * Origin header (server-to-server, monitors, same-origin GET navigations) pass.
 */
export function evaluateCors(input: {
  method: string;
  pathname: string;
  origin: string | null;
  selfOrigin: string;
  allowed: Set<string>;
}): CorsDecision {
  const method = input.method.toUpperCase();
  if (PUBLIC_API_PATHS.includes(input.pathname)) {
    return method === "OPTIONS" ? { action: "preflight", allowOrigin: "*" } : { action: "pass", allowOrigin: "*" };
  }

  if (!input.origin) {
    return method === "OPTIONS" ? { action: "reject", reason: "Preflight without Origin." } : { action: "pass", allowOrigin: null };
  }

  const origin = input.origin === "null" ? null : normalizeOrigin(input.origin);
  const isSelf = origin === input.selfOrigin;
  const isAllowed = origin !== null && (isSelf || input.allowed.has(origin));

  if (method === "OPTIONS") {
    return isAllowed ? { action: "preflight", allowOrigin: origin } : { action: "reject", reason: "Origin not allowed." };
  }
  if (!isAllowed && !SAFE_METHODS.has(method)) {
    return { action: "reject", reason: "Origin not allowed." };
  }
  // Cross-origin GETs from unknown origins still run but get no CORS header,
  // so the browser withholds the response from the calling page.
  return { action: "pass", allowOrigin: isAllowed && !isSelf ? origin : null };
}
