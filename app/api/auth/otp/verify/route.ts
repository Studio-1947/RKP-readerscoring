import { NextResponse } from "next/server";
import crypto from "crypto";
import { bridgeEmail, bridgeSupabaseSession } from "@/lib/server/auth-bridge";

const BASE_URL = "https://backend.rajkamalprakashan.com/api/v1/auth";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const res = await fetch(`${BASE_URL}/otp/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    const data = await res.json().catch(() => ({}));

    if (res.ok) {
      // OTP readers have no password, so derive a stable server-only one per identity.
      const identifier = bridgeEmail(body);
      const password = identifier ? crypto.createHash("sha256").update(identifier + process.env.SUPABASE_SERVICE_ROLE_KEY).digest("hex") : "";
      const session = await bridgeSupabaseSession(body, password);
      if (!session) {
        return NextResponse.json({ message: "OTP verified, but your reading session could not be started. Please try again." }, { status: 503 });
      }
      data.supabaseSession = session;
    }

    const response = NextResponse.json(data, { status: res.status });
    const setCookies = res.headers.getSetCookie?.() || [];
    for (const cookie of setCookies) {
      response.headers.append("Set-Cookie", cookie);
    }
    return response;
  } catch (error) {
    console.error("auth/otp/verify failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
