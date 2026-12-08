import { readFileSync } from "node:fs";
import ts from "typescript";

// Load a real route component with its server imports replaced by globals, so
// tests exercise the actual handler code (validation, auth, query building)
// without a live Supabase project.
export async function loadRoute(relativePath) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
    .replace(/^import[^\n]*$/gm, "");
  const prelude = [
    "const requireAdmin = (...args) => globalThis.__requireAdmin(...args);",
    "const passageRecord = (...args) => globalThis.__records.passageRecord(...args);",
    "const quizRecord = (...args) => globalThis.__records.quizRecord(...args);",
    "const passageIssues = (...args) => globalThis.__records.passageIssues(...args);",
    "const clean = (...args) => globalThis.__records.clean(...args);",
    "const scheduleInput = (...args) => globalThis.__records.scheduleInput(...args);",
    "const recordContentChange = (...args) => globalThis.__history.recordContentChange(...args);",
    "const recordBulkContentChange = (...args) => globalThis.__history.recordBulkContentChange(...args);",
    "const defaultRiskSettings = globalThis.__settings?.defaultRiskSettings;",
    "const loadRiskSettings = (...args) => globalThis.__settings.loadRiskSettings(...args);",
    "const normalizeRiskSettings = (...args) => globalThis.__settings.normalizeRiskSettings(...args);",
  ].join("\n");
  return import(`data:text/javascript;base64,${Buffer.from(`${prelude}\n${js}`).toString("base64")}`);
}

export async function loadModule(relativePath) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
}

export const loadRecords = () => loadModule("../lib/server/content-records.ts");

const chainable = ["select", "eq", "neq", "in", "ilike", "or", "gte", "lte", "gt", "lt", "order", "limit", "range", "update", "upsert", "insert", "delete", "is", "contains"];

// Returns { admin, calls }. Every terminal operation is recorded with the table
// and the ordered list of builder calls, then answered by `handler`.
export function createFakeAdmin(handler = () => ({ data: null, error: null, count: null })) {
  const calls = [];
  const admin = {
    from(table) {
      const state = { table, ops: [] };
      const builder = {};
      const record = (terminal) => {
        const call = { table, ops: state.ops, terminal };
        calls.push(call);
        return handler(call) ?? { data: null, error: null, count: null };
      };
      chainable.forEach((name) => { builder[name] = (...args) => { state.ops.push({ name, args }); return builder; }; });
      builder.maybeSingle = () => Promise.resolve(record("maybeSingle"));
      builder.single = () => Promise.resolve(record("single"));
      builder.then = (resolve, reject) => Promise.resolve(record("await")).then(resolve, reject);
      builder.catch = (reject) => Promise.resolve(record("await")).then(undefined, reject);
      return builder;
    },
    auth: { admin: {
      listUsers: async (options) => { const call = { table: "auth.users", ops: [], options, terminal: "listUsers" }; calls.push(call); return handler(call) ?? { data: { users: [] }, error: null }; },
      updateUserById: async (id, attributes) => { const call = { table: "auth.users.update", ops: [], options: { id, attributes }, terminal: "updateUserById" }; calls.push(call); return handler(call) ?? { data: { user: { id } }, error: null }; },
    } },
  };
  return { admin, calls };
}

export const op = (call, name) => call.ops.find((item) => item.name === name);
export const opsOf = (call, name) => call.ops.filter((item) => item.name === name);
export const callMatching = (calls, table, name) => [...calls].reverse().find((call) => call.table === table && (!name || op(call, name)));
