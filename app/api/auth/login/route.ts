import { NextResponse } from "next/server";
import { bridgeSupabaseSession } from "@/lib/server/auth-bridge";

const BASE_URL = "https://backend.rajkamalprakashan.com/api/v1/auth";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const res = await fetch(`${BASE_URL}/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": request.headers.get("user-agent") || "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
        "Accept": "application/json"
      },
      body: JSON.stringify(body),
    });

    const data = await res.json().catch(() => ({}));

    if (res.ok) {
      const session = await bridgeSupabaseSession(body, typeof body.password === "string" ? body.password : "");
      if (!session) {
        return NextResponse.json({ message: "Signed in to Rajkamal, but your reading session could not be started. Please try again." }, { status: 503 });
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
    console.error("auth/login failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
