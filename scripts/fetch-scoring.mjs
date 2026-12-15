// 선발 배점 기준(D6 API)과 육군 기술행정병 지난 1차 합격선(F1 파일)을 받아 공개 사본을 만든다.
//   node scripts/fetch-scoring.mjs              # 둘 다 받는다(D6는 .env 또는 환경 변수 DATA_GO_KR_KEY 필요, F1은 키 없이)
//   node scripts/fetch-scoring.mjs --only=d6    # 하나만
//   node scripts/fetch-scoring.mjs --only=f1
//   node scripts/fetch-scoring.mjs --from-raw   # 받아 둔 data/raw/scoring-rows.json·cutlines.csv로 다시 만든다
// 결과: data/scoring/<군>.json(D6, 군사특기별 최신 회차만), data/cutlines.json(F1). 원본은 data/raw/(커밋 안 함, D6는 약 41만 행이라 gzip).
// 하나가 실패해도 다른 하나는 만든다. 실패가 있으면 종료 코드 1(자동 갱신은 이것을 '경고'로만 다룬다).
// 인증키·요청 주소는 출력하거나 저장하지 않는다.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { parsePage } from '../js/status.js';
import { normalizeScoringRow, buildScoringSnapshot, parseCutlineCsv, buildCutlineSnapshot } from '../js/scoring.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
// 명세서(MMA_OPENAPI_0006 v1.1)의 주소. 1300000 뒤 빗금 두 개가 있어야 서비스를 찾는다(빗금 하나면 NO_OPENAPI_SERVICE_ERROR).
export const D6_URL = 'https://apis.data.go.kr/1300000//bjGiJun/list/bjGiJun/list';
export const F1 = {
  page: 'https://www.data.go.kr/data/15130030/fileData.do',
  lookup: 'https://www.data.go.kr/tcs/dss/selectFileDataDownload.do',
  download: 'https://www.data.go.kr/cmm/cmm/fileDownload.do',
  publicDataPk: '15130030',
  publicDataDetailPk: 'uddi:6fc43be2-e8a9-4404-b49d-a8164f389a69',
};
const ROWS = 1000, MAX_PAGES = 800, TIMEOUT_MS = 90_000; // D6는 2026-12 기준 약 412쪽

async function readKey(env = process.env) {
  if (env.DATA_GO_KR_KEY?.trim()) return env.DATA_GO_KR_KEY.trim();
  try {
    let key = (await readFile(resolve(ROOT, '.env'), 'utf8')).match(/^DATA_GO_KR_KEY=(.*)$/m)?.[1].trim() ?? '';
    if (/^(["']).*\1$/.test(key)) key = key.slice(1, -1);
    return key;
  } catch { return ''; }
}

const gatewayError = xml => xml.match(/<returnAuthMsg>([^<]*)<\/returnAuthMsg>/)?.[1] ?? xml.match(/<errMsg>([^<]*)<\/errMsg>/)?.[1];

export async function fetchD6(key, { fetchImpl = fetch, log = console.log } = {}) {
  if (!key) throw new Error('DATA_GO_KR_KEY가 없어 배점 기준(D6)을 받지 못했어요');
  const hide = text => String(text).split(key).join('***').split(encodeURIComponent(key)).join('***');
  async function page(no) {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetchImpl(`${D6_URL}?serviceKey=${encodeURIComponent(key)}&pageNo=${no}&numOfRows=${ROWS}`, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
        const body = await res.text();
        const gateway = gatewayError(body);
        if (gateway) { const e = new Error(`배점 기준(D6) 응답 오류: ${gateway}`); e.final = true; throw e; }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return parsePage(body);
      } catch (e) {
        if (e.final || attempt >= 3) throw new Error(hide(`${no}쪽: ${e.message}`));
        await new Promise(done => setTimeout(done, 3000 * attempt));
      }
    }
  }
  const fetchedAt = new Date().toISOString();
  const first = await page(1);
  const pages = Math.ceil(first.totalCount / ROWS);
  if (pages > MAX_PAGES) throw new Error(`배점 기준(D6) 쪽 수가 너무 많아요: ${pages}`);
  const items = [...first.items];
  for (let no = 2; no <= pages; no++) {
    const next = await page(no);
    if (next.totalCount !== first.totalCount) throw new Error('받는 중 D6 전체 행 수가 바뀜: 다시 실행하세요');
    items.push(...next.items);
    if (no % 50 === 0 || no === pages) log(`D6 ${no}/${pages}쪽`);
  }
  if (items.length !== first.totalCount) throw new Error(`D6 행 수 불일치 ${items.length}/${first.totalCount}`);
  return { source: D6_URL.replace(/\?.*/, ''), fetchedAt, totalCount: first.totalCount, rows: items.map(normalizeScoringRow) };
}

// 공공데이터포털 파일 내려받기: 상세 페이지 버튼과 같은 순서(파일 번호 조회 → 내려받기). 로그인·키 필요 없음.
export async function fetchF1({ fetchImpl = fetch } = {}) {
  const form = new URLSearchParams({ publicDataPk: F1.publicDataPk, publicDataDetailPk: F1.publicDataDetailPk, atchFileId: '', fileDetailSn: '1', publicDataTyCode: 'PR0051' });
  const res = await fetchImpl(F1.lookup, { method: 'POST', body: form, headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`합격선 파일 정보 조회 실패: HTTP ${res.status}`);
  const info = JSON.parse(await res.text());
  if (info.status !== true || !/^FILE_\d+$/.test(info.atchFileId ?? '')) throw new Error('합격선 파일 정보 형식이 달라요');
  const detail = info.dataSetFileDetailInfo ?? {};
  const url = `${F1.download}?atchFileId=${info.atchFileId}&fileDetailSn=${encodeURIComponent(info.fileDetailSn ?? '1')}`;
  const file = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!file.ok) throw new Error(`합격선 파일 내려받기 실패: HTTP ${file.status}`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  // 병무청 CSV는 EUC-KR(CP949). UTF-8로 올라오는 날에 대비해 먼저 UTF-8로 읽어 본다.
  let text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (!text.includes('모집년도')) text = new TextDecoder('euc-kr').decode(bytes);
  return {
    text,
    meta: {
      fetchedAt: new Date().toISOString(), page: F1.page, file: detail.dataNm ?? '',
      fileUpdatedAt: String(detail.updtDt ?? '').slice(0, 10), atchFileId: info.atchFileId,
    },
  };
}

const writeLines = (head, list) => `{"meta": ${JSON.stringify(head, null, 1)},\n${list.key}: [\n${list.items.map(r => JSON.stringify(r)).join(',\n')}\n]}\n`;

export async function main(args = process.argv.slice(2), { root = ROOT, env = process.env, fetchImpl = fetch, log = console.log } = {}) {
  const only = args.find(a => a.startsWith('--only='))?.slice(7);
  const fromRaw = args.includes('--from-raw');
  const raw = name => resolve(root, 'data/raw', name);
  await mkdir(resolve(root, 'data/raw'), { recursive: true });
  const failures = [];
  const done = {};

  if (!only || only === 'd6') {
    try {
      const data = fromRaw ? JSON.parse(gunzipSync(await readFile(raw('scoring-rows.json.gz')))) : await fetchD6(await readKey(env), { fetchImpl, log });
      if (!fromRaw) await writeFile(raw('scoring-rows.json.gz'), gzipSync(JSON.stringify(data)));
      const byBranch = buildScoringSnapshot(data.rows, data.fetchedAt, data.totalCount);
      const count = Object.values(byBranch).reduce((sum, b) => sum + b.rules.length, 0);
      if (!count) throw new Error('배점 기준(D6)에 군사특기 행이 없어요');
      await rm(resolve(root, 'data/scoring'), { recursive: true, force: true });
      await mkdir(resolve(root, 'data/scoring'), { recursive: true });
      for (const [군, snap] of Object.entries(byBranch)) {
        await writeFile(resolve(root, `data/scoring/${군}.json`), `{"meta": ${JSON.stringify(snap.meta, null, 1)},\n"tables": [\n${snap.tables.map(t => JSON.stringify(t)).join(',\n')}\n],\n"rules": [\n${snap.rules.map(r => JSON.stringify(r)).join(',\n')}\n]}\n`);
      }
      done.d6 = { rows: data.rows.length, specialties: count };
      log(`배점 기준: 행 ${data.rows.length}개 → 군사특기 ${count}개 (${Object.entries(byBranch).map(([b, v]) => `${b} ${v.rules.length}`).join(', ')})`);
    } catch (e) { failures.push(e.message); log(`배점 기준(D6) 실패: ${e.message}`); }
  }
  if (!only || only === 'f1') {
    try {
      let text, meta;
      if (fromRaw) ({ text, meta } = JSON.parse(await readFile(raw('cutlines-raw.json'), 'utf8')));
      else { ({ text, meta } = await fetchF1({ fetchImpl })); await writeFile(raw('cutlines-raw.json'), JSON.stringify({ text, meta }) + '\n'); }
      const rows = parseCutlineCsv(text);
      if (rows.length < 100) throw new Error(`합격선 행이 너무 적어요: ${rows.length}`);
      const snap = buildCutlineSnapshot(rows, meta);
      await writeFile(resolve(root, 'data/cutlines.json'), writeLines(snap.meta, { key: '"cutlines"', items: snap.cutlines }));
      done.f1 = { rows: rows.length, specialties: snap.cutlines.length };
      log(`합격선: 행 ${rows.length}개 → 군사특기 ${snap.cutlines.length}개 (${snap.meta.years.join('·')})`);
    } catch (e) { failures.push(e.message); log(`합격선(F1) 실패: ${e.message}`); }
  }
  return { done, failures };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(({ failures }) => { if (failures.length) process.exitCode = 1; }).catch(e => { console.error(e.message); process.exitCode = 1; });
}
