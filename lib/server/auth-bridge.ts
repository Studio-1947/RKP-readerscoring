import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/server/supabase";

// After the Rajkamal backend has verified a reader, give them a matching
// Supabase session so their attempts and profile are tied to an account.
// The Rajkamal backend is the source of truth: if the Supabase password is
// stale we reset it to the one the backend just accepted.

type Identity = { email?: unknown; phone?: unknown; countryCode?: unknown };

// Only email/password sign-in is enabled in Supabase, so phone-only readers
// get a stable internal address derived from their number.
const PHONE_EMAIL_DOMAIN = "phone.rkp-readerscoring.invalid";

export function bridgeEmail(identity: Identity): string | null {
  const email = typeof identity.email === "string" ? identity.email.trim().toLowerCase() : "";
  if (email.includes("@")) return email;
  const raw = `${typeof identity.countryCode === "string" ? identity.countryCode : ""}${typeof identity.phone === "string" ? identity.phone : ""}`;
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 8 ? `${digits}@${PHONE_EMAIL_DOMAIN}` : null;
}

function createPublicClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase public credentials are not configured.");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

// Look up by the auth user's own email, which Supabase keeps unique.
// reader_profiles.email is not usable: anonymous readers type any email into
// their profile, so several profiles (including anonymous users) can share one.
async function findAuthUserId(admin: SupabaseClient, email: string): Promise<string | null> {
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) return null;
    const match = data.users.find((user) => !user.is_anonymous && user.email?.toLowerCase() === email);
    if (match) return match.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

export async function bridgeSupabaseSession(identity: Identity, password: string): Promise<Session | null> {
  const email = bridgeEmail(identity);
  if (!email || !password) return null;

  const client = createPublicClient();
  const first = await client.auth.signInWithPassword({ email, password });
  if (first.data.session) return first.data.session;

  const admin = createAdminClient();
  const phone = typeof identity.phone === "string" ? identity.phone : undefined;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: phone ? { phone } : {} });
  if (created.error) {
    const userId = await findAuthUserId(admin, email);
    if (!userId) {
      console.error("auth-bridge: could not create or find Supabase user", created.error.message);
      return null;
    }
    const updated = await admin.auth.admin.updateUserById(userId, { password, email_confirm: true });
    if (updated.error) {
      console.error("auth-bridge: could not update Supabase user", updated.error.message);
      return null;
    }
  }

  const second = await client.auth.signInWithPassword({ email, password });
  if (!second.data.session) console.error("auth-bridge: sign-in failed after sync", second.error?.message);
  return second.data.session ?? null;
}
