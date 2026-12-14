// 병무청_모집병 군지원 접수현황(D3) 전체를 받아 군사특기별 '최근 1년 접수 인원' 스냅샷(data/applicants.json)을 만든다.
// 후보 목록의 마지막 정렬 기준으로만 쓴다. 경쟁률이나 합격 가능성으로 해석하지 않는다.
//   node scripts/fetch-status-snapshot.mjs            # .env의 DATA_GO_KR_KEY로 받아서 만든다
//   node scripts/fetch-status-snapshot.mjs --from-raw # 받아 둔 data/raw/status-rows.json으로 다시 만든다
// 인증키·요청 주소는 출력하거나 저장하지 않는다. 원본 행은 data/raw/(커밋 안 함)에만 둔다.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { parsePage, normalize, STATUS_SOURCE } from '../js/status.js';
import { buildApplicantSnapshot } from '../js/applicants.js';

const ROOT = new URL('../', import.meta.url);
const RAW = new URL('data/raw/status-rows.json', ROOT);
const OUT = new URL('data/applicants.json', ROOT);
const D3_URL = 'https://apis.data.go.kr/1300000/MJBGJWJeopSuHH4/list';
const ROWS = 1000, MAX_PAGES = 30, PAGE_TIMEOUT_MS = 60_000;

async function fetchPage(key, page) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${D3_URL}?serviceKey=${encodeURIComponent(key)}&pageNo=${page}&numOfRows=${ROWS}`,
        { signal: AbortSignal.timeout(PAGE_TIMEOUT_MS), redirect: 'error' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parsePage(await res.text());
    } catch (error) {
      if (attempt >= 3) throw new Error(`${page}쪽 받기 실패: ${error.message.replaceAll(key, '***')}`);
      await new Promise(done => setTimeout(done, 3000 * attempt));
    }
  }
}

async function download() {
  const env = await readFile(new URL('.env', ROOT), 'utf8');
  const key = env.match(/^DATA_GO_KR_KEY=(.*)$/m)?.[1].trim();
  if (!key) throw new Error('.env에 DATA_GO_KR_KEY가 없습니다');
  const fetchedAt = new Date().toISOString();
  const first = await fetchPage(key, 1);
  const pageCount = Math.ceil(first.totalCount / ROWS);
  if (pageCount > MAX_PAGES) throw new Error('최대 쪽 수 초과');
  const items = [...first.items];
  for (let page = 2; page <= pageCount; page++) {
    const next = await fetchPage(key, page);
    if (next.totalCount !== first.totalCount) throw new Error('받는 중 전체 행 수가 바뀜: 다시 실행하세요');
    items.push(...next.items);
    console.log(`${page}/${pageCount}쪽`);
  }
  if (items.length !== first.totalCount) throw new Error('전체 행 수 불일치');
  const raw = { source: STATUS_SOURCE, fetchedAt, totalCount: first.totalCount, rows: items.map(item => normalize(item)) };
  await mkdir(new URL('data/raw/', ROOT), { recursive: true });
  await writeFile(RAW, JSON.stringify(raw) + '\n');
  return raw;
}

const raw = process.argv.includes('--from-raw') ? JSON.parse(await readFile(RAW, 'utf8')) : await download();
const snapshot = buildApplicantSnapshot(raw.rows, raw.fetchedAt);
// 한 줄에 군사특기 하나: 갱신할 때 무엇이 바뀌었는지 diff로 보기 쉽게.
await writeFile(OUT, `{"meta": ${JSON.stringify(snapshot.meta, null, 1)},\n"counts": [\n${snapshot.counts.map(row => JSON.stringify(row)).join(',\n')}\n]}\n`);
console.log(`행 ${raw.rows.length}개 → 군사특기 ${snapshot.counts.length}개 (기간 ${snapshot.meta.from}~${snapshot.meta.to})`);
