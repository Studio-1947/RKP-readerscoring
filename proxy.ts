import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { CORS_HEADERS, configuredOrigins, evaluateCors } from "@/lib/cors";

const allowed = configuredOrigins(process.env);

export function proxy(request: NextRequest) {
  const decision = evaluateCors({
    method: request.method,
    pathname: request.nextUrl.pathname,
    origin: request.headers.get("origin"),
    selfOrigin: request.nextUrl.origin,
    allowed,
  });

  if (decision.action === "reject") {
    return NextResponse.json({ error: decision.reason }, { status: 403, headers: { Vary: "Origin" } });
  }

  if (decision.action === "preflight") {
    return new NextResponse(null, {
      status: 204,
      headers: { ...CORS_HEADERS, "Access-Control-Allow-Origin": decision.allowOrigin, Vary: "Origin" },
    });
  }

  const response = NextResponse.next();
  response.headers.append("Vary", "Origin");
  if (decision.allowOrigin) {
    response.headers.set("Access-Control-Allow-Origin", decision.allowOrigin);
    for (const [key, value] of Object.entries(CORS_HEADERS)) response.headers.set(key, value);
  }
  return response;
}

export const config = {
  matcher: "/api/:path*",
};
