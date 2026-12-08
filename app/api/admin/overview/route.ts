import { requireAdmin } from "@/lib/server/admin";
import { loadRiskSettings } from "@/lib/server/admin-settings";

export const dynamic = "force-dynamic";

type AdminContext = NonNullable<Awaited<ReturnType<typeof requireAdmin>>>;

const pageSize = (value: string | null) => Math.min(100, Math.max(5, Math.floor(Number(value) || 10)));
const pageNumber = (value: string | null) => Math.max(1, Math.floor(Number(value) || 1));
const term = (value: string | null) => (value ?? "").trim().slice(0, 120);
// Commas and wildcards are meaningful inside PostgREST filter strings.
const filterSafe = (value: string) => value.replace(/[%_,]/g, " ");

async function sectionResponse(auth: AdminContext, url: URL, section: string) {
  const page = pageNumber(url.searchParams.get("page")); const size = pageSize(url.searchParams.get("pageSize"));
  const q = term(url.searchParams.get("q")); const from = (page - 1) * size; const to = from + size - 1;
  const paged = (items: unknown[], total: number) => Response.json({ items, total, page, pageSize: size });
  const failure = (message: string) => Response.json({ error: message }, { status: 500 });

  if (section === "readers") {
    // Auth users are the source of truth for the directory, and the admin API
    // can only list them in pages of 1000, so filtering and paging happen here.
    const [profiles, users, suspensions] = await Promise.all([
      auth.admin.from("reader_profiles").select("id,full_name,username,email,place,created_at"),
      auth.admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
      auth.admin.from("reader_suspensions").select("reader_id,action,expires_at,created_at").order("created_at", { ascending: false }).limit(1000),
    ]);
    if (profiles.error) return failure(profiles.error.message);
    if (users.error) return failure(users.error.message);
    if (suspensions.error) return failure(suspensions.error.message);
    const stateByReader = new Map<string, { suspended_until: string | null; banned: boolean }>();
    const now = Date.now();
    (suspensions.data ?? []).forEach((row) => {
      if (stateByReader.has(row.reader_id)) return;
      if (row.action === "reinstate") stateByReader.set(row.reader_id, { suspended_until: null, banned: false });
      else if (row.action === "ban") stateByReader.set(row.reader_id, { suspended_until: null, banned: true });
      else stateByReader.set(row.reader_id, { suspended_until: row.expires_at && Date.parse(row.expires_at) > now ? row.expires_at : null, banned: false });
    });
    const profilesById = new Map((profiles.data ?? []).map((profile) => [profile.id, profile]));
    const needle = q.toLowerCase();
    const matched = (users.data.users ?? []).map((user) => {
      const profile = profilesById.get(user.id);
      return { id: user.id, full_name: profile?.full_name ?? null, username: profile?.username ?? null, email: profile?.email ?? user.email ?? null, place: profile?.place ?? null, created_at: profile?.created_at ?? user.created_at, suspended_until: stateByReader.get(user.id)?.suspended_until ?? null, banned: stateByReader.get(user.id)?.banned ?? false };
    }).filter((reader) => !needle || [reader.full_name, reader.username, reader.email, reader.place].some((value) => value?.toLowerCase().includes(needle)))
      .sort((left, right) => right.created_at.localeCompare(left.created_at));
    return paged(matched.slice(from, to + 1), matched.length);
  }

  if (section === "reading" || section === "quiz") {
    const isReading = section === "reading";
    const table = isReading ? "reading_attempts" : "quiz_attempts";
    const columns = isReading ? "reader_id,created_at,passage_title,words_per_minute,total_score,duration_seconds" : "reader_id,created_at,quiz_title,total_score";
    const titleColumn = isReading ? "passage_title" : "quiz_title";
    const { data, error, count } = await auth.admin.from(table).select(columns, { count: "exact" }).ilike(titleColumn, `%${filterSafe(q)}%`).order("created_at", { ascending: false }).range(from, to);
    if (error) return failure(error.message);
    return paged(data ?? [], count ?? 0);
  }

  if (section === "flags") {
    const base = auth.admin.from("moderation_flags").select("id,reader_id,reason,status,source,notes,assigned_to,created_at,resolved_at", { count: "exact" });
    const filtered = q ? base.or(`reason.ilike.%${filterSafe(q)}%,assigned_to.ilike.%${filterSafe(q)}%`) : base;
    const { data, error, count } = await filtered.order("created_at", { ascending: false }).range(from, to);
    if (error) return failure(error.message);
    const ids = (data ?? []).map((flag) => flag.id);
    const { data: events, error: eventError } = ids.length
      ? await auth.admin.from("moderation_flag_events").select("id,flag_id,actor,from_status,to_status,note,created_at").in("flag_id", ids).order("created_at", { ascending: false })
      : { data: [], error: null };
    if (eventError) return failure(eventError.message);
    return paged((data ?? []).map((flag) => ({ ...flag, events: (events ?? []).filter((event) => event.flag_id === flag.id) })), count ?? 0);
  }

  if (section === "passages") {
    const { data, error, count } = await auth.admin.from("reader_passages").select("id,title,sequence,difficulty_editorial,lines,reference_text,word_count_whitespace,status,updated_at", { count: "exact" }).ilike("title", `%${filterSafe(q)}%`).order("updated_at", { ascending: false }).range(from, to);
    if (error) return failure(error.message);
    return paged(data ?? [], count ?? 0);
  }

  if (section === "quizzes") {
    const base = auth.admin.from("admin_quizzes").select("id,title_en,title_hi,status,is_active,updated_at", { count: "exact" });
    const filtered = q ? base.or(`title_en.ilike.%${filterSafe(q)}%,title_hi.ilike.%${filterSafe(q)}%`) : base;
    const { data, error, count } = await filtered.order("updated_at", { ascending: false }).range(from, to);
    if (error) return failure(error.message);
    return paged(data ?? [], count ?? 0);
  }

  return Response.json({ error: "Unknown admin section." }, { status: 400 });
}

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  const url = new URL(request.url); const section = url.searchParams.get("section");
  if (section) return sectionResponse(auth, url, section);

  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const settings = await loadRiskSettings(auth.admin);
  const [profiles, reading, quiz, flags, passages, quizzes, users] = await Promise.all([
    auth.admin.from("reader_profiles").select("id,full_name,username,email,place,created_at"),
    auth.admin.from("reading_attempts").select("reader_id,created_at,total_score,words_per_minute,duration_seconds,passage_title").gte("created_at", since).order("created_at", { ascending: false }).limit(500),
    auth.admin.from("quiz_attempts").select("reader_id,created_at,total_score,quiz_title").gte("created_at", since).order("created_at", { ascending: false }).limit(500),
    auth.admin.from("moderation_flags").select("id,reader_id,source,reason,status,created_at").order("created_at", { ascending: false }).limit(100),
    auth.admin.from("reader_passages").select("id,title,status,updated_at").order("updated_at", { ascending: false }).limit(100),
    auth.admin.from("admin_quizzes").select("id,title_en,title_hi,status,updated_at").order("updated_at", { ascending: false }).limit(100),
    auth.admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ]);
  const results = [profiles, reading, quiz, flags, passages, quizzes, users];
  const failure = results.find((result) => result.error)?.error;
  if (failure) return Response.json({ error: `Admin data is unavailable: ${failure.message}` }, { status: 500 });
  const profilesById = new Map((profiles.data ?? []).map((profile) => [profile.id, profile]));
  const readers = (users.data.users ?? []).map((user) => {
    const profile = profilesById.get(user.id);
    return { id: user.id, full_name: profile?.full_name ?? null, username: profile?.username ?? null, email: profile?.email ?? user.email ?? null, place: profile?.place ?? null, created_at: profile?.created_at ?? user.created_at };
  });
  const reads = reading.data ?? [];
  const quizAttempts = quiz.data ?? [];
  const readingSignals = reads
    .filter((attempt) => attempt.words_per_minute > settings.readingWpm || (attempt.total_score >= settings.readingScore && attempt.duration_seconds < settings.readingMinSeconds))
    .map((attempt) => ({
      reader_id: attempt.reader_id, created_at: attempt.created_at,
      kind: attempt.words_per_minute > settings.readingWpm ? "Unusually high reading speed" : "Near-perfect reading score in very short time",
      detail: `${attempt.passage_title} · ${attempt.words_per_minute} WPM · ${attempt.total_score}/100`,
    }));
  const attemptsByReader = new Map<string, typeof quizAttempts>();
  quizAttempts.forEach((attempt) => { const list = attemptsByReader.get(attempt.reader_id) ?? []; list.push(attempt); attemptsByReader.set(attempt.reader_id, list); });
  const windowMs = settings.quizRepeatMinutes * 60_000;
  const quizSignals: typeof readingSignals = [];
  attemptsByReader.forEach((attempts, readerId) => {
    const sorted = [...attempts].sort((left, right) => Date.parse(left.created_at) - Date.parse(right.created_at));
    const repeated = sorted.find((attempt) => {
      const at = Date.parse(attempt.created_at);
      return sorted.filter((other) => { const time = Date.parse(other.created_at); return time >= at - windowMs && time <= at; }).length >= settings.quizRepeatCount;
    });
    if (repeated) quizSignals.push({ reader_id: readerId, created_at: repeated.created_at, kind: "Repeated quiz attempts in a short window", detail: `${repeated.quiz_title} · ${repeated.total_score}/100 · ${settings.quizRepeatCount}+ attempts in ${settings.quizRepeatMinutes} min` });
  });
  const suspicious = [...readingSignals, ...quizSignals].sort((left, right) => right.created_at.localeCompare(left.created_at));
  return Response.json({
    metrics: { readers: readers.length, activeReaders: new Set([...reads, ...quizAttempts].map((item) => item.reader_id)).size, readingAttempts: reads.length, quizAttempts: quizAttempts.length, openFlags: (flags.data ?? []).filter((flag) => flag.status === "open").length },
    readers: readers.slice(0, 100), reading: reads.slice(0, 50), quizAttempts: quizAttempts.slice(0, 50), flags: flags.data ?? [], suspicious, passages: passages.data ?? [], quizzes: quizzes.data ?? [],
  });
}
