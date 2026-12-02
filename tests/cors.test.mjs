import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../lib/cors.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { configuredOrigins, evaluateCors } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

const self = 'https://rkp-readerscoring.vercel.app';
const allowed = configuredOrigins({ ALLOWED_ORIGINS: 'https://rajkamal.example, not a url ,https://admin.rajkamal.example/' });
const run = (method, origin, pathname = '/api/attempts/quiz') => evaluateCors({ method, pathname, origin, selfOrigin: self, allowed });

test('parses ALLOWED_ORIGINS and Vercel hosts, dropping invalid entries', () => {
  assert.deepEqual([...allowed].sort(), ['https://admin.rajkamal.example', 'https://rajkamal.example']);
  const withVercel = configuredOrigins({ VERCEL_URL: 'rkp-abc.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'rkp-readerscoring.vercel.app' });
  assert.ok(withVercel.has('https://rkp-abc.vercel.app'));
  assert.ok(withVercel.has('https://rkp-readerscoring.vercel.app'));
});

test('same-origin and no-Origin requests pass without a CORS header', () => {
  assert.deepEqual(run('POST', self), { action: 'pass', allowOrigin: null });
  assert.deepEqual(run('POST', null), { action: 'pass', allowOrigin: null });
  assert.deepEqual(run('GET', null, '/api/health'), { action: 'pass', allowOrigin: null });
});

test('allow-listed origin gets its origin echoed and preflight approved', () => {
  assert.deepEqual(run('POST', 'https://rajkamal.example'), { action: 'pass', allowOrigin: 'https://rajkamal.example' });
  assert.deepEqual(run('OPTIONS', 'https://admin.rajkamal.example'), { action: 'preflight', allowOrigin: 'https://admin.rajkamal.example' });
});

test('unknown origins cannot write or preflight; GETs run but are not exposed', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal(run(method, 'https://evil.example').action, 'reject');
  assert.deepEqual(run('GET', 'https://evil.example'), { action: 'pass', allowOrigin: null });
});

test('lookalike, null and malformed origins are rejected for writes', () => {
  for (const origin of ['null', 'https://rkp-readerscoring.vercel.app.evil.example', 'http://rkp-readerscoring.vercel.app', 'garbage', 'https://rajkamal.example:8443']) {
    assert.equal(run('POST', origin).action, 'reject', origin);
  }
});

test('public API docs stay open to every origin', () => {
  assert.deepEqual(run('GET', 'https://evil.example', '/api/openapi.json'), { action: 'pass', allowOrigin: '*' });
  assert.deepEqual(run('OPTIONS', 'https://evil.example', '/api/docs/swagger.json'), { action: 'preflight', allowOrigin: '*' });
});
