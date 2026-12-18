// 자료 자동 갱신(scripts/refresh-data.mjs, scripts/refresh-notify.mjs, api/data-watchdog.mjs) 검사. 실제 네트워크는 쓰지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  contentOf, decideD2, roundsMissingInD1, largeChanges, readHeader, refresh, D2_MAX_AGE_MS, RECHECK_COMMIT_MS, probeAll, probeWithRetry, PROBE_RETRY_DELAYS_MS,
} from '../scripts/refresh-data.mjs';
import { createGitHub, main as notify, FAILURE_TITLE, REVIEW_TITLE } from '../scripts/refresh-notify.mjs';
import { createWatchdog, WATCH_TITLE, MAX_SILENCE_MS } from '../api/data-watchdog.mjs';

const HOUR = 3_600_000;
const T0 = Date.parse('2026-12-15T00:00:00Z');
const xml = total => `<?xml version="1.0"?><response><header><resultCode>00</resultCode><resultMsg>NORMAL SERVICE.</resultMsg></header><body><items><item><a>1</a></item></items><numOfRows>1</numOfRows><pageNo>1</pageNo><totalCount>${total}</totalCount></body></response>`;
const okFetch = total => async () => new Response(xml(total), { status: 200 });

test('readHeader reads the result code, total count and gateway errors', () => {
  assert.deepEqual(readHeader(xml(42)), { resultCode: '00', totalCount: 42, error: null });
  const denied = '<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>';
  assert.equal(readHeader(denied).error, 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR');
  assert.equal(readHeader(denied).totalCount, null);
});

test('probeAll never leaks the key, even when an error message carries it', async () => {
  const key = 'SECRET/KEY+==';
  const results = await probeAll(key, { fetchImpl: async url => { throw new Error(`failed ${url}`); } });
  for (const r of Object.values(results)) {
    assert.equal(r.reachable, false);
    assert.ok(!r.error.includes('SECRET'), r.error);
  }
  const ok = await probeAll(key, { fetchImpl: okFetch(7) });
  assert.equal(ok.D2.totalCount, 7);
  assert.equal(ok.D2.reachable, true);
});

test('contentOf ignores only fetch times in meta and sources', () => {
  const a = contentOf('x.json', JSON.stringify({ meta: { fetchedAt: '1', fetchStartedAt: '2', from: '3', to: '4', totalCount: 9 }, rows: [1] }));
  const b = contentOf('x.json', JSON.stringify({ meta: { fetchedAt: '5', fetchStartedAt: '6', from: '7', to: '8', totalCount: 9 }, rows: [1] }));
  assert.equal(a, b);
  assert.notEqual(a, contentOf('x.json', JSON.stringify({ meta: { fetchedAt: '1', totalCount: 10 }, rows: [1] })));
  assert.notEqual(a, contentOf('x.json', JSON.stringify({ meta: { fetchedAt: '1', totalCount: 9 }, rows: [2] })));
  const r1 = contentOf('r.json', JSON.stringify({ sources: [{ fetchedAt: 'a', totalCount: 1 }], total: 5 }));
  assert.equal(r1, contentOf('r.json', JSON.stringify({ sources: [{ fetchedAt: 'b', totalCount: 1 }], total: 5 })));
});

test('decideD2 refetches only when needed', () => {
  const cache = { complete: true, totalCount: 100, fetchedAt: new Date(T0).toISOString() };
  assert.equal(decideD2({ cache, probeTotal: 100, now: T0 + HOUR }).fresh, false);
  assert.equal(decideD2({ cache, probeTotal: 101, now: T0 + HOUR }).fresh, true);
  assert.equal(decideD2({ cache, probeTotal: 100, now: T0 + D2_MAX_AGE_MS }).fresh, true);
  assert.deepEqual(decideD2({ cache: { ...cache, complete: false }, probeTotal: 100, now: T0 }).resume, true);
  assert.equal(decideD2({ cache: { ...cache, complete: false }, probeTotal: 101, now: T0 }).resume, undefined);
  assert.equal(decideD2({ cache: null, probeTotal: 100, now: T0 }).fresh, true);
  assert.equal(decideD2({ cache, probeTotal: 100, now: T0, force: true }).fresh, true);
});

test('roundsMissingInD1 lists open or upcoming D3 rounds that D1 does not have', () => {
  const specialties = [{ 군: '공군', 모집일정: [{ 년도: '2026', 회차: '11' }] }, { 군: '해병', 모집일정: [{ 년도: '2026', 회차: '992' }] }];
  const rows = [
    { 군: '공군', 년도: '2026', 회차: '11', 접수시작: '20261028', 접수종료: '20261103' }, // 끝난 회차: 안 봄
    { 군: '공군', 년도: '2026', 회차: '12', 접수시작: '20261127', 접수종료: '20261216' },
    { 군: '공군', 년도: '2026', 회차: '12', 접수시작: '20261127', 접수종료: '20261216' }, // 같은 회차 다른 줄
    { 군: '해병', 년도: '2026', 회차: '992', 접수시작: '20261221', 접수종료: '20261222' },
  ];
  assert.deepEqual(roundsMissingInD1(rows, specialties, Date.parse('2026-12-15T03:00:00Z')).map(r => `${r.군}${r.회차}`), ['공군12']);
});

test('largeChanges flags big drops and stays quiet for normal changes', () => {
  const base = { d1: { specialties: 300, perBranch: { 육군: 200, 공군: 100 } }, d2: { rows: 1000, perBranch: { 육군: 900, 공군: 100 } }, join: { matchRate: 53 }, applicants: { specialties: 300 } };
  assert.deepEqual(largeChanges(base, { d1: { specialties: 295, perBranch: { 육군: 196, 공군: 99 } }, d2: { rows: 990, perBranch: { 육군: 890, 공군: 100 } }, join: { matchRate: 52 }, applicants: { specialties: 290 } }), []);
  const bad = largeChanges(base, { d1: { specialties: 200, perBranch: { 육군: 200 } }, d2: { rows: 800, perBranch: { 육군: 800, 공군: 0 } }, join: { matchRate: 30 }, applicants: { specialties: 100 } });
  assert.ok(bad.length >= 5, bad.join('\n'));
  assert.deepEqual(largeChanges({ d1: null, d2: null, join: null, applicants: null }, base), []);
});

// ---------- refresh() 전체 흐름: 가짜 수집기로 공개 파일을 바꿔 가며 확인 ----------
async function makeRoot({ cacheTotal = 3, cacheAt = T0, withScoring = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'refresh-'));
  const at = new Date(T0).toISOString();
  const d1meta = { source: 's1', fetchedAt: at, fetchStartedAt: at, totalCount: 4 };
  const d2meta = { source: 's2', fetchedAt: at, fetchStartedAt: at, totalCount: 3 };
  await mkdir(join(root, 'data/eligibility/육군'), { recursive: true });
  await mkdir(join(root, 'data/raw/d2'), { recursive: true });
  await writeFile(join(root, 'data/specialties.json'), JSON.stringify({ meta: d1meta, specialties: [
    { 군: '육군', 특기코드: '1', 모집일정: [{ 년도: '2026', 회차: '1' }] }, { 군: '육군', 특기코드: '2', 모집일정: [] }] }) + '\n');
  await writeFile(join(root, 'data/join-report.json'), JSON.stringify({ sources: [d1meta, d2meta], total: { rates: { codeAndName: 50 } } }) + '\n');
  await writeFile(join(root, 'data/eligibility/index.json'), JSON.stringify({ meta: d2meta, branches: { 육군: { rowCount: 3 } } }) + '\n');
  await writeFile(join(root, 'data/eligibility/육군/0.json'), '{"names":[]}\n');
  await writeFile(join(root, 'data/applicants.json'), JSON.stringify({ meta: { fetchedAt: at, from: '20251215', to: '20261215' }, counts: [['육군', '1', 'a', 5, 1]] }) + '\n');
  if (withScoring) {
    await mkdir(join(root, 'data/scoring'), { recursive: true });
    await writeFile(join(root, 'data/scoring/육군.json'), JSON.stringify({ meta: { fetchedAt: at, totalCount: 2 }, tables: [[]], rules: [{ 군: '육군', table: 0 }] }) + '\n');
  }
  await writeFile(join(root, 'data/raw/d2/manifest.json'), JSON.stringify({ complete: true, totalCount: cacheTotal, pages: { 1: { fetchedAt: new Date(cacheAt).toISOString() } } }));
  return root;
}

// 실제 스크립트 대신: 같은 내용에 시각만 새로 쓰거나(change 없음), 내용을 바꾼다.
function fakeRunner(root, { now, change = null, codes = [], scoring = 'ok' } = {}) {
  const calls = [];
  return async (_node, [script]) => {
    calls.push(script);
    if (codes.length) { const code = codes.shift(); if (code !== 0) return code; }
    const at = new Date(now).toISOString();
    if (script.endsWith('fetch-data.mjs')) {
      const s = JSON.parse(await readFile(join(root, 'data/specialties.json'), 'utf8'));
      s.meta.fetchedAt = s.meta.fetchStartedAt = at;
      if (change === 'd1-small') s.specialties.push({ 군: '육군', 특기코드: '3', 모집일정: [] });
      if (change === 'd1-large') s.specialties = s.specialties.slice(0, 1);
      await writeFile(join(root, 'data/specialties.json'), JSON.stringify(s) + '\n');
      const j = JSON.parse(await readFile(join(root, 'data/join-report.json'), 'utf8'));
      j.sources[0] = s.meta;
      await writeFile(join(root, 'data/join-report.json'), JSON.stringify(j) + '\n');
    } else if (script.endsWith('fetch-scoring.mjs')) {
      if (scoring === 'fail') return 1;
      await mkdir(join(root, 'data/scoring'), { recursive: true });
      await writeFile(join(root, 'data/scoring/육군.json'), JSON.stringify({ meta: { fetchedAt: at, totalCount: 2 }, tables: [[]], rules: [{ 군: '육군', table: 0 }] }) + '\n');
    } else {
      const a = JSON.parse(await readFile(join(root, 'data/applicants.json'), 'utf8'));
      a.meta.fetchedAt = at;
      await writeFile(join(root, 'data/applicants.json'), JSON.stringify(a) + '\n');
      await mkdir(join(root, 'data/raw'), { recursive: true });
      await writeFile(join(root, 'data/raw/status-rows.json'), JSON.stringify({ rows: [{ 군: '육군', 년도: '2026', 회차: '2', 접수시작: '20261215', 접수종료: '20261220' }] }));
    }
    return 0;
  };
}

test('refresh restores public files when nothing changed and the copy is recent', async () => {
  const root = await makeRoot();
  const original = await readFile(join(root, 'data/specialties.json'), 'utf8');
  const now = T0 + HOUR;
  const result = await refresh({ root, key: 'k', now: () => now, fetchImpl: okFetch(3), runner: fakeRunner(root, { now }) });
  assert.equal(result.commit, false);
  assert.equal(result.contentChanged, false);
  assert.equal(result.d2.fresh, false);
  assert.equal(await readFile(join(root, 'data/specialties.json'), 'utf8'), original);
  assert.deepEqual(result.missingRounds.map(r => r.회차), ['2']);
  assert.match(result.summary, /육군 2026년 2회차/);
});

test('refresh keeps new fetch times once a day even without content changes', async () => {
  const root = await makeRoot();
  const now = T0 + RECHECK_COMMIT_MS + HOUR;
  const result = await refresh({ root, key: 'k', now: () => now, fetchImpl: okFetch(3), runner: fakeRunner(root, { now }) });
  assert.equal(result.commit, true);
  assert.equal(result.contentChanged, false);
  assert.equal(result.official.keep && result.applicants.keep, true);
  assert.match(result.commitMessage, /^자료 자동 갱신: 내용 그대로, 확인 시각만 갱신/);
  assert.equal(JSON.parse(await readFile(join(root, 'data/specialties.json'), 'utf8')).meta.fetchedAt, new Date(now).toISOString());
});

test('refresh reports small and large content changes', async () => {
  let root = await makeRoot();
  let now = T0 + HOUR;
  let result = await refresh({ root, key: 'k', now: () => now, fetchImpl: okFetch(3), runner: fakeRunner(root, { now, change: 'd1-small' }) });
  assert.equal(result.contentChanged, true);
  assert.equal(result.commit, true);
  assert.deepEqual(result.large, []);
  assert.match(result.commitMessage, /^자료 자동 갱신: 군사특기 3개/);

  root = await makeRoot();
  result = await refresh({ root, key: 'k', now: () => now, fetchImpl: okFetch(3), runner: fakeRunner(root, { now, change: 'd1-large' }) });
  assert.ok(result.large.some(r => r.includes('군사특기 수가 2개 → 1개')), result.large.join('\n'));
  assert.match(result.summary, /사람 확인이 필요한 큰 변화/);
});

test('refresh refetches D2 when the count changes and resumes stopped fetches', async () => {
  const root = await makeRoot({ cacheTotal: 3 });
  const now = T0 + HOUR;
  const runner = fakeRunner(root, { now, codes: [2, 2, 0, 0] });
  const result = await refresh({ root, key: 'k', now: () => now, fetchImpl: okFetch(4), runner });
  assert.equal(result.d2.fresh, true);
  assert.match(result.d2.reason, /3 → 4/);
  assert.deepEqual(await readdir(join(root, 'data/raw')).then(list => list.includes('d2')), false);
});

test('refresh fails clearly without a key, on API errors, and on script failures', async () => {
  const root = await makeRoot();
  await assert.rejects(refresh({ root, key: '' }), /DATA_GO_KR_KEY/);
  const denied = async () => new Response('<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>');
  await assert.rejects(refresh({ root, key: 'k', fetchImpl: denied, runner: async () => 0 }), /SERVICE_KEY_IS_NOT_REGISTERED_ERROR/);
  await assert.rejects(refresh({ root, key: 'k', now: () => T0, fetchImpl: okFetch(3), runner: async () => 1 }), /fetch-data\.mjs 실패/);
});

test('the first portal check waits and retries when the portal cannot be reached', async () => {
  const offline = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) });
  // 두 번 연결 실패 뒤 성공 → 갱신은 그대로 진행
  let calls = 0;
  const flaky = async () => { calls++; if (calls <= 2) throw offline(); return new Response(xml(3), { status: 200 }); };
  const waits = [];
  const probe = await probeWithRetry('https://example.test/d2', 'k', { fetchImpl: flaky, sleep: async ms => { waits.push(ms); }, log: () => {} });
  assert.equal(probe.totalCount, 3);
  assert.deepEqual(waits, PROBE_RETRY_DELAYS_MS.slice(0, 2));
  // HTTP 5xx도 다시 시도
  let hits = 0;
  const busy = async () => (++hits === 1 ? new Response('busy', { status: 503 }) : new Response(xml(5), { status: 200 }));
  assert.equal((await probeWithRetry('https://example.test/d2', 'k', { fetchImpl: busy, sleep: async () => {}, log: () => {} })).totalCount, 5);
  // 끝내 안 되면 '닿지 못함'과 진짜 이유(cause)를 남긴다
  const root = await makeRoot();
  await assert.rejects(
    refresh({ root, key: 'k', fetchImpl: async () => { throw offline(); }, sleep: async () => {}, runner: async () => 0 }),
    /공공데이터포털에 닿지 못함\(4번 시도\): fetch failed \(UND_ERR_CONNECT_TIMEOUT\)/,
  );
  // 키 오류처럼 포털이 답한 실패는 기다리지 않는다
  const denied = async () => new Response('<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>');
  const slept = [];
  await assert.rejects(refresh({ root, key: 'k', fetchImpl: denied, sleep: async ms => { slept.push(ms); }, runner: async () => 0 }), /SERVICE_KEY_IS_NOT_REGISTERED_ERROR/);
  assert.deepEqual(slept, []);
});

// ---------- 알림 이슈 ----------
function fakeGitHub(issues = []) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const path = url.replace(/^https:\/\/api\.github\.com/, '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method ?? 'GET', path, body });
    if (path.includes('/issues?state=open')) return Response.json(issues);
    if (path.endsWith('/pulls')) return new Response('{}', { status: 403 });
    if (init.method === 'POST' && path.endsWith('/issues')) return Response.json({ number: 77 }, { status: 201 });
    return Response.json({});
  };
  return { calls, fetchImpl };
}

test('failure notices open one issue, then comment on it, and success closes it', async () => {
  const env = { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '5' };
  let gh = fakeGitHub();
  assert.equal((await notify(['failure', '--step=검사'], env, gh.fetchImpl)).action, 'opened');
  const created = gh.calls.find(c => c.method === 'POST');
  assert.equal(created.body.title, FAILURE_TITLE);
  assert.match(created.body.body, /멈춘 단계: 검사/);
  assert.match(created.body.body, /actions\/runs\/5/);

  gh = fakeGitHub([{ number: 3, title: FAILURE_TITLE }]);
  assert.deepEqual(await notify(['failure'], env, gh.fetchImpl), { action: 'commented', number: 3 });
  gh = fakeGitHub([{ number: 3, title: FAILURE_TITLE }]);
  assert.deepEqual(await notify(['success'], env, gh.fetchImpl), { action: 'closed', number: 3 });
  assert.ok(gh.calls.some(c => c.method === 'PATCH' && c.body.state === 'closed'));
  gh = fakeGitHub([{ number: 4, title: '다른 이슈' }, { number: 5, title: FAILURE_TITLE, pull_request: {} }]);
  assert.deepEqual(await createGitHub({ token: 't', repo: 'o/r', fetchImpl: gh.fetchImpl }).closeIfOpen(FAILURE_TITLE, 'x'), { action: 'none' });
});

test('review notice links the branch when Actions may not open pull requests', async () => {
  const root = await mkdtemp(join(tmpdir(), 'notify-'));
  await writeFile(join(root, 'r.json'), JSON.stringify({ summary: '- 군사특기 318 → 200개' }));
  const gh = fakeGitHub();
  await notify(['review', `--result=${join(root, 'r.json')}`, '--branch=data-refresh/20261215-0517'], { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r' }, gh.fetchImpl);
  const issue = gh.calls.find(c => c.method === 'POST' && c.path.endsWith('/issues')).body;
  assert.equal(issue.title, REVIEW_TITLE);
  assert.match(issue.body, /compare\/main\.\.\.data-refresh\/20261215-0517/);
  assert.match(issue.body, /318 → 200/);
});

// ---------- 멈춤 감시 ----------
function fakeWatch({ workflow = { state: 'active' }, lastSuccess = T0, issues = [], status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const path = url.replace(/^https:\/\/api\.github\.com/, '');
    calls.push({ method: init.method ?? 'GET', path, body: init.body && JSON.parse(init.body), auth: init.headers?.Authorization });
    if (path.endsWith('/actions/workflows/data-refresh.yml')) return status === 200 ? Response.json(workflow) : new Response('{}', { status });
    if (path.includes('/runs?')) return Response.json({ workflow_runs: lastSuccess ? [{ updated_at: new Date(lastSuccess).toISOString(), html_url: 'https://x/run' }] : [] });
    if (path.includes('/issues?state=open')) return Response.json(issues);
    return Response.json({ number: 9 }, { status: 201 });
  };
  return { calls, fetchImpl };
}
const req = (auth) => new Request('https://example.test/api/data-watchdog', { headers: auth ? { authorization: auth } : {} });
const env = { FEEDBACK_GITHUB_TOKEN: 'fb' };

test('watchdog does nothing before the workflow is on main', async () => {
  const w = fakeWatch({ status: 404 });
  const body = await (await createWatchdog({ fetchImpl: w.fetchImpl, now: () => T0 })(req(), env)).json();
  assert.equal(body.alert, 'not-installed');
  assert.equal(w.calls.length, 1);
});

test('watchdog opens one issue when runs stop, and closes it when healthy again', async () => {
  let w = fakeWatch({ lastSuccess: T0 });
  let body = await (await createWatchdog({ fetchImpl: w.fetchImpl, now: () => T0 + MAX_SILENCE_MS + HOUR })(req(), env)).json();
  assert.equal(body.healthy, false);
  assert.equal(body.alert, 'opened');
  const created = w.calls.find(c => c.method === 'POST');
  assert.equal(created.body.title, WATCH_TITLE);
  assert.match(created.path, /mimipa-feedback\/issues$/);

  w = fakeWatch({ lastSuccess: T0, issues: [{ number: 9, title: WATCH_TITLE }] });
  body = await (await createWatchdog({ fetchImpl: w.fetchImpl, now: () => T0 + MAX_SILENCE_MS + HOUR })(req(), env)).json();
  assert.equal(body.alert, 'already-open');
  assert.ok(!w.calls.some(c => c.method === 'POST'));

  w = fakeWatch({ lastSuccess: T0, issues: [{ number: 9, title: WATCH_TITLE }] });
  body = await (await createWatchdog({ fetchImpl: w.fetchImpl, now: () => T0 + HOUR })(req(), env)).json();
  assert.equal(body.healthy, true);
  assert.equal(body.alert, 'closed');
});

test('watchdog flags inactivity shutdown but respects a manual pause', async () => {
  let w = fakeWatch({ workflow: { state: 'disabled_inactivity' } });
  let body = await (await createWatchdog({ fetchImpl: w.fetchImpl, now: () => T0 + HOUR })(req(), env)).json();
  assert.match(body.problems[0], /60일/);
  w = fakeWatch({ workflow: { state: 'disabled_manually' }, lastSuccess: null });
  body = await (await createWatchdog({ fetchImpl: w.fetchImpl, now: () => T0 + 99 * HOUR })(req(), env)).json();
  assert.equal(body.healthy, true);
});

test('watchdog checks CRON_SECRET when set and works without a feedback token', async () => {
  const w = fakeWatch({ lastSuccess: null });
  const handler = createWatchdog({ fetchImpl: w.fetchImpl, now: () => T0 });
  assert.equal((await handler(req(), { CRON_SECRET: 's' })).status, 401);
  assert.equal((await handler(req('Bearer wrong'), { CRON_SECRET: 's' })).status, 401);
  const body = await (await handler(req('Bearer s'), { CRON_SECRET: 's' })).json();
  assert.equal(body.alert, 'no-token');
  assert.equal(body.healthy, false);
});

test('refresh adds the scoring copy, and a scoring failure is only a warning', async () => {
  let root = await makeRoot({ withScoring: false });
  const now = T0 + HOUR;
  let result = await refresh({ root, key: 'k', now: () => now, fetchImpl: okFetch(3), runner: fakeRunner(root, { now }) });
  assert.equal(result.scoring.changed, true);
  assert.equal(result.commit, true);
  assert.match(result.commitMessage, /배점·합격선 1·-개/);
  assert.deepEqual(result.warnings, []);

  root = await makeRoot({ withScoring: false });
  result = await refresh({ root, key: 'k', now: () => now, fetchImpl: okFetch(3), runner: fakeRunner(root, { now, scoring: 'fail' }) });
  assert.equal(result.scoring.changed, false);
  assert.equal(result.commit, false);
  assert.match(result.summary, /경고[\s\S]*fetch-scoring\.mjs 종료 코드 1/);
});
