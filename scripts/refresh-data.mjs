// 병무청 자료 자동 갱신. GitHub Actions(.github/workflows/data-refresh.yml)가 6시간마다 실행한다. 사람이 맥에서 돌려도 된다.
//   node scripts/refresh-data.mjs --probe               D1·D2·D3에 한 행씩 요청해 연결과 전체 건수만 확인(키가 없으면 연결만)
//   node scripts/refresh-data.mjs [--force-d2] [--result=파일]
//     1) D2 전체 건수를 1번 확인해(포털에 닿지 않으면 30·90·180초 뒤 다시 시도) D2를 통째로 다시 받을지 정한다(건수 변화·캐시 없음·7일 경과·--force-d2).
//     2) D1은 매번 통째로 다시 받고, D2는 새로 받거나 받아 둔 캐시로 다시 만든다(scripts/fetch-data.mjs).
//     3) D3 접수현황으로 정렬용 접수 인원 사본을 다시 만든다(scripts/fetch-status-snapshot.mjs).
//     4) 선발 배점 기준(D6)·육군 합격선(F1) 사본을 다시 만든다(scripts/fetch-scoring.mjs). 실패해도 경고만 남기고 예전 사본을 둔다.
//     5) 내용이 그대로이고 사본이 20시간 안에 확인된 것이면 공개 파일을 원래대로 되돌린다(불필요한 커밋·배포 방지).
//     6) 변화가 너무 크면 large로 표시한다. 워크플로가 이때는 main에 바로 넣지 않고 사람 검토로 돌린다.
// git·GitHub에는 손대지 않는다. 결과는 --result 파일(JSON)과 화면 요약으로 남긴다.
// 키는 환경 변수 DATA_GO_KR_KEY 또는 .env에서 읽고, 출력·파일에 남기지 않는다.
import { readFile, writeFile, readdir, rm, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const ENDPOINTS = {
  D1: 'https://apis.data.go.kr/1300000/gsTgMastr/list/gsTgMastr/list',
  D2: 'https://apis.data.go.kr/1300000/mjbJiWon/list',
  D3: 'https://apis.data.go.kr/1300000/MJBGJWJeopSuHH4/list',
  D6: 'https://apis.data.go.kr/1300000//bjGiJun/list/bjGiJun/list', // 1300000 뒤 빗금 두 개(명세서 그대로)
};
const HOUR = 3_600_000;
export const D2_MAX_AGE_MS = 7 * 24 * HOUR; // 건수가 그대로여도 이 기간마다 D2를 통째로 다시 받는다(같은 건수에서 내용만 바뀐 경우 대비).
export const RECHECK_COMMIT_MS = 20 * HOUR; // 내용이 그대로여도 사본 확인 시각이 이보다 오래되면 시각만 새로 커밋한다(하루 1번 정도).
export const LIMITS = { specialtiesDrop: 0.10, branchDrop: 0.30, d2RowsDrop: 0.10, matchRateDrop: 10, applicantsDrop: 0.30, scoringDrop: 0.30 };
const MAX_FETCH_RUNS = 12; // fetch-data.mjs는 25분마다 멈췄다 이어받는다(종료 코드 2). 최대 약 5시간.

const OFFICIAL = ['data/specialties.json', 'data/join-report.json', 'data/eligibility'];
const APPLICANTS = ['data/applicants.json'];
const SCORING = ['data/scoring', 'data/cutlines.json'];

function makeRedactor(key) {
  const variants = [key, encodeURIComponent(key)];
  try { variants.push(decodeURIComponent(key)); } catch { /* 그대로 */ }
  return text => {
    let out = String(text);
    for (const v of variants.filter(Boolean)) out = out.split(v).join('[REDACTED]');
    return out.replace(/(serviceKey=)[^&\s<>"']+/gi, '$1[REDACTED]');
  };
}

export async function readKey(root = ROOT, env = process.env) {
  if (env.DATA_GO_KR_KEY?.trim()) return env.DATA_GO_KR_KEY.trim();
  try {
    const text = await readFile(resolve(root, '.env'), 'utf8');
    let key = text.match(/^DATA_GO_KR_KEY=(.*)$/m)?.[1].trim() ?? '';
    if (/^(["']).*\1$/.test(key)) key = key.slice(1, -1);
    return key;
  } catch { return ''; }
}

// ---------- 한 행 요청: 연결 확인·전체 건수 ----------
export function readHeader(xml) {
  const tag = name => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1];
  const total = tag('totalCount');
  return {
    resultCode: tag('resultCode') ?? null,
    totalCount: total !== undefined && /^\d+$/.test(total) ? Number(total) : null,
    error: tag('returnAuthMsg') ?? tag('errMsg') ?? (tag('resultCode') !== '00' ? tag('resultMsg') : undefined) ?? null,
  };
}

export async function probeOne(endpoint, key, { fetchImpl = fetch, timeoutMs = 60_000 } = {}) {
  const url = new URL(endpoint);
  if (key) url.searchParams.set('serviceKey', key);
  url.searchParams.set('pageNo', '1');
  url.searchParams.set('numOfRows', '1');
  const started = Date.now();
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
  const body = await response.text();
  const header = readHeader(body);
  return { http: response.status, ms: Date.now() - started, ...header, sample: header.resultCode ? undefined : body.slice(0, 120) };
}

// 연결 자체가 안 될 때(포털 순간 장애·연결 시간 초과·HTTP 5xx)만 잠시 뒤 다시 시도한다.
// 키 오류처럼 포털이 정상적으로 답한 실패는 바로 돌려준다(기다려도 안 풀림).
export const PROBE_RETRY_DELAYS_MS = [30_000, 90_000, 180_000]; // 최대 약 5분 기다림
const wait = ms => new Promise(done => setTimeout(done, ms));

export function fetchErrorText(e) {
  if (e?.name === 'TimeoutError') return '시간 초과';
  const cause = e?.cause?.code ?? e?.cause?.name; // Node fetch는 'fetch failed'만 주고 진짜 이유는 cause에 있다.
  return cause && !String(e.message).includes(cause) ? `${e.message} (${cause})` : String(e?.message ?? e);
}

export async function probeWithRetry(endpoint, key, { fetchImpl = fetch, sleep = wait, delays = PROBE_RETRY_DELAYS_MS, log = console.log } = {}) {
  for (let attempt = 0; ; attempt++) {
    let problem;
    try {
      const probe = await probeOne(endpoint, key, { fetchImpl });
      if (probe.http < 500) return probe;
      problem = `HTTP ${probe.http}`;
      if (attempt >= delays.length) return probe;
    } catch (e) {
      problem = fetchErrorText(e);
      if (attempt >= delays.length) throw new Error(`공공데이터포털에 닿지 못함(${attempt + 1}번 시도): ${problem}`);
    }
    log(`공공데이터포털 연결 실패(${problem}). ${delays[attempt] / 1000}초 뒤 다시 시도 ${attempt + 1}/${delays.length}`);
    await sleep(delays[attempt]);
  }
}

export async function probeAll(key, options = {}) {
  const redact = makeRedactor(key);
  const results = {};
  for (const [id, endpoint] of Object.entries(ENDPOINTS)) {
    try { results[id] = await probeOne(endpoint, key, options); }
    catch (e) { results[id] = { reachable: false, error: redact(fetchErrorText(e)) }; }
    results[id].reachable ??= true;
    if (results[id].sample) results[id].sample = redact(results[id].sample);
  }
  return results;
}

// ---------- 공개 파일 상태: 내용 지문(시각 제외)과 요약 수치 ----------
async function listFiles(root, path) {
  const full = resolve(root, path);
  try {
    const entries = await readdir(full, { withFileTypes: true });
    const nested = await Promise.all(entries.map(e => e.isDirectory() ? listFiles(root, `${path}/${e.name}`) : [`${path}/${e.name}`]));
    return nested.flat();
  } catch (e) {
    if (e.code === 'ENOTDIR') return [path];
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

const TIME_KEYS = new Set(['fetchedAt', 'fetchStartedAt', 'from', 'to']);
// 수집·확인 시각만 다른 경우를 '내용 그대로'로 보기 위해 meta·sources의 시각 칸을 지운 뒤 지문을 만든다.
export function contentOf(path, text) {
  if (!path.endsWith('.json')) return text;
  const value = JSON.parse(text);
  const strip = meta => meta && typeof meta === 'object' ? Object.fromEntries(Object.entries(meta).filter(([k]) => !TIME_KEYS.has(k))) : meta;
  if (value && typeof value === 'object') {
    if ('meta' in value) value.meta = strip(value.meta);
    if (Array.isArray(value.sources)) value.sources = value.sources.map(strip);
  }
  return JSON.stringify(value);
}

export async function readGroup(root, paths) {
  const files = new Map();
  for (const path of paths) for (const file of await listFiles(root, path)) files.set(file, await readFile(resolve(root, file)));
  const hash = createHash('sha256');
  for (const file of [...files.keys()].sort()) hash.update(file).update('\0').update(contentOf(file, files.get(file).toString('utf8'))).update('\0');
  return { files, digest: hash.digest('hex') };
}

async function readJSON(root, path) {
  try { return JSON.parse(await readFile(resolve(root, path), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

export async function summarize(root) {
  const specialties = await readJSON(root, 'data/specialties.json');
  const eligibility = await readJSON(root, 'data/eligibility/index.json');
  const join = await readJSON(root, 'data/join-report.json');
  const applicants = await readJSON(root, 'data/applicants.json');
  const scoringFiles = await Promise.all((await listFiles(root, 'data/scoring')).map(file => readJSON(root, file)));
  const scoring = scoringFiles.length ? { meta: scoringFiles[0].meta, rules: scoringFiles.flatMap(f => f.rules) } : null;
  const cutlines = await readJSON(root, 'data/cutlines.json');
  const perBranch = {};
  for (const s of specialties?.specialties ?? []) perBranch[s.군] = (perBranch[s.군] ?? 0) + 1;
  return {
    d1: specialties && { fetchedAt: specialties.meta.fetchedAt, rows: specialties.meta.totalCount, specialties: specialties.specialties.length, perBranch },
    d2: eligibility && { fetchedAt: eligibility.meta.fetchedAt, rows: eligibility.meta.totalCount,
      perBranch: Object.fromEntries(Object.entries(eligibility.branches ?? {}).map(([b, v]) => [b, v.rowCount])) },
    join: join && { matchRate: join.total?.rates?.codeAndName ?? null },
    applicants: applicants && { fetchedAt: applicants.meta.fetchedAt, specialties: applicants.counts.length },
    scoring: scoring && { fetchedAt: scoring.meta.fetchedAt, rows: scoring.meta.totalCount, specialties: scoring.rules.length },
    cutlines: cutlines && { fetchedAt: cutlines.meta.fetchedAt, rows: cutlines.meta.rowCount, specialties: cutlines.cutlines.length, fileUpdatedAt: cutlines.meta.fileUpdatedAt },
  };
}

// ---------- 변화 크기 판단 ----------
const drop = (before, after) => before > 0 ? (before - after) / before : 0;
export function largeChanges(before, after, limits = LIMITS) {
  const reasons = [];
  if (before.d1 && after.d1) {
    if (drop(before.d1.specialties, after.d1.specialties) > limits.specialtiesDrop) reasons.push(`군사특기 수가 ${before.d1.specialties}개 → ${after.d1.specialties}개로 크게 줄었습니다.`);
    for (const [branch, count] of Object.entries(before.d1.perBranch)) {
      const next = after.d1.perBranch[branch] ?? 0;
      if (drop(count, next) > limits.branchDrop) reasons.push(`${branch} 군사특기가 ${count}개 → ${next}개로 크게 줄었습니다.`);
    }
  }
  if (before.d2 && after.d2) {
    if (drop(before.d2.rows, after.d2.rows) > limits.d2RowsDrop) reasons.push(`지원가능 정보가 ${before.d2.rows}행 → ${after.d2.rows}행으로 크게 줄었습니다.`);
    for (const [branch, rows] of Object.entries(before.d2.perBranch)) {
      const next = after.d2.perBranch[branch] ?? 0;
      if (drop(rows, next) > limits.branchDrop) reasons.push(`${branch} 지원가능 정보가 ${rows}행 → ${next}행으로 크게 줄었습니다.`);
    }
  }
  if (before.join?.matchRate != null && after.join?.matchRate != null && before.join.matchRate - after.join.matchRate > limits.matchRateDrop) {
    reasons.push(`D1·D2 연결 비율이 ${before.join.matchRate}% → ${after.join.matchRate}%로 크게 떨어졌습니다.`);
  }
  if (before.applicants && after.applicants && drop(before.applicants.specialties, after.applicants.specialties) > limits.applicantsDrop) {
    reasons.push(`접수 인원 사본의 군사특기가 ${before.applicants.specialties}개 → ${after.applicants.specialties}개로 크게 줄었습니다.`);
  }
  for (const [id, label] of [['scoring', '선발 배점 기준'], ['cutlines', '육군 합격선']]) {
    if (before[id] && after[id] && drop(before[id].specialties, after[id].specialties) > limits.scoringDrop) {
      reasons.push(`${label} 사본의 군사특기가 ${before[id].specialties}개 → ${after[id].specialties}개로 크게 줄었습니다.`);
    }
  }
  return reasons;
}

// ---------- D3에 있는데 D1에 없는 접수 회차(병무청 쪽 반영 지연 신호) ----------
const ymd = date => new Date(date + 9 * HOUR).toISOString().slice(0, 10).replaceAll('-', '');
export function roundsMissingInD1(statusRows, specialties, now = Date.now()) {
  const today = ymd(now);
  const inD1 = new Set();
  for (const s of specialties) for (const r of s.모집일정) inD1.add(`${s.군}|${r.년도}|${Number(r.회차)}`);
  const missing = new Map();
  for (const row of statusRows) {
    if (!row.접수종료 || row.접수종료 < today) continue; // 아직 접수 중이거나 앞으로 열릴 회차만 본다.
    const key = `${row.군}|${row.년도}|${Number(row.회차)}`;
    if (!inD1.has(key) && !missing.has(key)) missing.set(key, { 군: row.군, 년도: row.년도, 회차: row.회차, 접수시작: row.접수시작, 접수종료: row.접수종료 });
  }
  return [...missing.values()].sort((a, b) => `${a.군}${a.년도}${a.회차}`.localeCompare(`${b.군}${b.년도}${b.회차}`));
}

// ---------- D2를 통째로 다시 받을지 ----------
export function decideD2({ force = false, cache, probeTotal, now = Date.now() }) {
  if (force) return { fresh: true, reason: '수동 실행에서 D2 전체 재수집을 요청함' };
  if (!cache) return { fresh: true, reason: '받아 둔 D2 캐시가 없음' };
  // 지난 실행이 중간에 멈췄고 건수가 그대로면 받은 쪽은 두고 이어받는다.
  if (!cache.complete && cache.totalCount === probeTotal) return { fresh: true, resume: true, reason: `지난 D2 수집이 중간에 멈춰 이어받음(${probeTotal}행)` };
  if (!cache.complete) return { fresh: true, reason: `중간에 멈춘 D2 캐시의 건수가 달라 처음부터 받음 ${cache.totalCount} → ${probeTotal}` };
  if (probeTotal !== cache.totalCount) return { fresh: true, reason: `D2 전체 건수 변화 ${cache.totalCount} → ${probeTotal}` };
  const age = now - Date.parse(cache.fetchedAt);
  if (!(age < D2_MAX_AGE_MS)) return { fresh: true, reason: `마지막 전체 수집 후 ${Math.floor(age / (24 * HOUR))}일 지남` };
  return { fresh: false, reason: `D2 건수 그대로(${probeTotal}행), 받아 둔 캐시로 다시 만듦` };
}

async function readCacheManifest(root) {
  const manifest = await readJSON(root, 'data/raw/d2/manifest.json');
  if (!manifest) return null;
  const times = Object.values(manifest.pages ?? {}).map(p => p.fetchedAt).sort();
  return { complete: manifest.complete === true, totalCount: manifest.totalCount, fetchedAt: times.at(-1) };
}

function run(command, args, root) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit' });
    child.on('error', fail);
    child.on('close', code => done(code));
  });
}

async function restore(root, group) {
  const now = new Set();
  for (const path of group.paths) for (const file of await listFiles(root, path)) now.add(file);
  for (const file of now) if (!group.files.has(file)) await rm(resolve(root, file));
  for (const [file, bytes] of group.files) {
    await mkdir(dirname(resolve(root, file)), { recursive: true });
    await writeFile(resolve(root, file), bytes);
  }
}

const n = value => typeof value === 'number' ? value.toLocaleString('ko-KR') : String(value ?? '-');
const kst = iso => iso ? new Date(Date.parse(iso) + 9 * HOUR).toISOString().slice(0, 16).replace('T', ' ') : '-';

export function describe(result) {
  const { before, after, official, applicants, d2, large, missingRounds } = result;
  const scoring = result.scoring ?? { changed: false, keep: false };
  const warnings = result.warnings ?? [];
  const lines = [];
  const state = g => g.changed ? '내용 바뀜' : g.keep ? '내용 그대로, 확인 시각만 갱신' : '내용 그대로(커밋 안 함)';
  lines.push(`- 군사특기 정보(D1)·지원가능 정보(D2): ${state(official)}`);
  lines.push(`  - 군사특기 ${n(before.d1?.specialties)} → ${n(after.d1?.specialties)}개, D1 원본 ${n(before.d1?.rows)} → ${n(after.d1?.rows)}행`);
  lines.push(`  - D2 ${n(before.d2?.rows)} → ${n(after.d2?.rows)}행 (${d2.fresh ? '새로 받음' : '캐시 사용'}: ${d2.reason})`);
  lines.push(`  - D1·D2 연결 비율 ${before.join?.matchRate ?? '-'}% → ${after.join?.matchRate ?? '-'}%`);
  lines.push(`- 정렬용 접수 인원(D3): ${state(applicants)}, 군사특기 ${n(before.applicants?.specialties)} → ${n(after.applicants?.specialties)}개`);
  lines.push(`- 선발 배점 기준(D6)·육군 합격선(F1): ${state(scoring)}, 배점 군사특기 ${n(before.scoring?.specialties)} → ${n(after.scoring?.specialties)}개, 합격선 군사특기 ${n(before.cutlines?.specialties)} → ${n(after.cutlines?.specialties)}개`);
  lines.push(`- 확인 시각(한국시간): D1 ${kst(after.d1?.fetchedAt)}, D2 ${kst(after.d2?.fetchedAt)}, D3 ${kst(after.applicants?.fetchedAt)}, D6 ${kst(after.scoring?.fetchedAt)}, F1 ${kst(after.cutlines?.fetchedAt)}`);
  if (warnings.length) lines.push('', '**경고(나머지 자료는 정상 갱신)**', ...warnings.map(w => `- ${w}`));
  if (large.length) lines.push('', '**사람 확인이 필요한 큰 변화**', ...large.map(r => `- ${r}`));
  if (missingRounds.length) {
    lines.push('', '**접수현황(D3)엔 있는데 군사특기 정보(D1)엔 아직 없는 회차** (병무청 쪽 반영 지연일 수 있음)');
    for (const r of missingRounds) lines.push(`- ${r.군} ${r.년도}년 ${r.회차}회차 (접수 ${r.접수시작}~${r.접수종료})`);
  }
  return lines.join('\n');
}

export function commitMessage(result) {
  const parts = [];
  if (result.official.changed) parts.push(`군사특기 ${n(result.after.d1?.specialties)}개·지원가능 ${n(result.after.d2?.rows)}행`);
  if (result.applicants.changed) parts.push(`접수 인원 ${n(result.after.applicants?.specialties)}개`);
  if (result.scoring?.changed) parts.push(`배점·합격선 ${n(result.after.scoring?.specialties)}·${n(result.after.cutlines?.specialties)}개`);
  const title = parts.length ? `자료 자동 갱신: ${parts.join(', ')}` : '자료 자동 갱신: 내용 그대로, 확인 시각만 갱신';
  return `${title}\n\n${describe(result)}\n`;
}

// ---------- 갱신 실행 ----------
export async function refresh({ root = ROOT, key, forceD2 = false, now = Date.now, fetchImpl = fetch, runner = run, sleep = wait } = {}) {
  if (!key) throw new Error('DATA_GO_KR_KEY가 없습니다(환경 변수 또는 .env)');
  const redact = makeRedactor(key);
  const official = { paths: OFFICIAL, ...(await readGroup(root, OFFICIAL)) };
  const applicants = { paths: APPLICANTS, ...(await readGroup(root, APPLICANTS)) };
  const scoring = { paths: SCORING, ...(await readGroup(root, SCORING)) };
  const before = await summarize(root);

  let probeTotal;
  try {
    const probe = await probeWithRetry(ENDPOINTS.D2, key, { fetchImpl, sleep });
    if (probe.resultCode !== '00' || probe.totalCount === null) throw new Error(`D2 건수 확인 실패: HTTP ${probe.http}, ${probe.error ?? probe.resultCode ?? '응답 형식 다름'}`);
    probeTotal = probe.totalCount;
  } catch (e) { throw new Error(redact(e.message)); }
  const d2 = decideD2({ force: forceD2, cache: await readCacheManifest(root), probeTotal, now: now() });
  console.log(`D2: ${d2.reason} → ${d2.fresh ? '통째로 다시 받음' : '캐시로 다시 만듦'}`);

  await rm(resolve(root, 'data/raw/d1'), { recursive: true, force: true }); // D1은 10쪽이라 매번 새로 받는다.
  if (d2.fresh && !d2.resume) await rm(resolve(root, 'data/raw/d2'), { recursive: true, force: true });

  let code;
  for (let i = 1; i <= MAX_FETCH_RUNS; i++) {
    code = await runner(process.execPath, ['scripts/fetch-data.mjs'], root);
    if (code !== 2) break;
    console.log(`D2 수집 이어받기 ${i}/${MAX_FETCH_RUNS}`);
  }
  if (code !== 0) throw new Error(`fetch-data.mjs 실패(종료 코드 ${code})`);
  code = await runner(process.execPath, ['scripts/fetch-status-snapshot.mjs'], root);
  if (code !== 0) throw new Error(`fetch-status-snapshot.mjs 실패(종료 코드 ${code})`);
  // 배점·합격선은 덧붙은 자료라 실패해도 전체 갱신을 멈추지 않는다. 받은 쪽만 바뀌고 못 받은 쪽은 예전 사본이 남는다.
  const warnings = [];
  code = await runner(process.execPath, ['scripts/fetch-scoring.mjs'], root);
  if (code !== 0) warnings.push(`선발 배점 기준(D6) 또는 육군 합격선(F1)을 받지 못해 예전 사본을 그대로 둡니다(fetch-scoring.mjs 종료 코드 ${code}). 실행 기록에서 이유를 확인하세요.`);

  const after = await summarize(root);
  const newOfficial = await readGroup(root, OFFICIAL);
  const newApplicants = await readGroup(root, APPLICANTS);
  const newScoring = await readGroup(root, SCORING);
  const statusRows = (await readJSON(root, 'data/raw/status-rows.json'))?.rows ?? [];
  const specialtiesNow = (await readJSON(root, 'data/specialties.json'))?.specialties ?? [];
  const missingRounds = roundsMissingInD1(statusRows, specialtiesNow, now());

  const decide = (old, fresh, fetchedAt) => {
    const changed = old.digest !== fresh.digest;
    const keep = changed || !(now() - (fetchedAt ? Date.parse(fetchedAt) : NaN) < RECHECK_COMMIT_MS);
    return { changed, keep };
  };
  const officialState = decide(official, newOfficial, before.d1?.fetchedAt);
  const applicantsState = decide(applicants, newApplicants, before.applicants?.fetchedAt);
  // 사본이 아직 하나도 없으면(첫 실행 전·둘 다 실패) 시각만 갱신할 것도 없다.
  const scoringAt = before.cutlines?.fetchedAt ?? before.scoring?.fetchedAt;
  const scoringState = scoringAt || scoring.digest !== newScoring.digest ? decide(scoring, newScoring, scoringAt) : { changed: false, keep: false };
  // 어차피 커밋한다면 세 묶음의 확인 시각을 함께 새로 남긴다(하루 커밋 수를 줄임).
  if (officialState.keep || applicantsState.keep || scoringState.keep) officialState.keep = applicantsState.keep = scoringState.keep = true;
  if (!officialState.keep) await restore(root, official);
  if (!applicantsState.keep) await restore(root, applicants);
  if (!scoringState.keep) await restore(root, scoring);
  const finalAfter = await summarize(root);

  const changedLarge = largeChanges(
    { d1: officialState.changed ? before.d1 : null, d2: officialState.changed ? before.d2 : null,
      join: officialState.changed ? before.join : null, applicants: applicantsState.changed ? before.applicants : null,
      scoring: scoringState.changed ? before.scoring : null, cutlines: scoringState.changed ? before.cutlines : null },
    after);
  const result = {
    checkedAt: new Date(now()).toISOString(),
    before, after: finalAfter, d2: { ...d2, probeTotal, cacheUpdated: d2.fresh },
    official: officialState, applicants: applicantsState, scoring: scoringState,
    commit: officialState.keep || applicantsState.keep || scoringState.keep,
    contentChanged: officialState.changed || applicantsState.changed || scoringState.changed,
    large: changedLarge, missingRounds, warnings,
  };
  result.summary = describe(result);
  result.commitMessage = commitMessage(result);
  return result;
}

export async function main(args = process.argv.slice(2), { root = ROOT, env = process.env } = {}) {
  const key = await readKey(root, env);
  if (args.includes('--probe')) {
    const results = await probeAll(key);
    console.log(JSON.stringify(results, null, 1));
    const unreachable = Object.entries(results).filter(([, r]) => !r.reachable).map(([id]) => id);
    if (unreachable.length) throw new Error(`공공데이터포털에 닿지 못함: ${unreachable.join(', ')}`);
    if (key) {
      const bad = Object.entries(results).filter(([, r]) => r.resultCode !== '00').map(([id]) => id);
      if (bad.length) throw new Error(`키로 정상 응답을 받지 못함: ${bad.join(', ')}`);
    } else console.log('키 없이 연결만 확인했습니다(공공데이터포털이 응답함).');
    return;
  }
  const resultPath = args.find(a => a.startsWith('--result='))?.slice(9);
  const result = await refresh({ root, key, forceD2: args.includes('--force-d2') });
  console.log(`\n${result.summary}\n`);
  console.log(result.commit ? (result.contentChanged ? '→ 내용이 바뀌었습니다.' : '→ 확인 시각만 새로 남깁니다.') : '→ 바뀐 것이 없어 공개 파일을 그대로 두었습니다.');
  if (resultPath) await writeFile(resolve(root, resultPath), JSON.stringify(result, null, 1) + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e.message); process.exitCode = 1; });
}
