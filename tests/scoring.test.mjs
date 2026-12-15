import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseCsv, parseCutlineCsv, buildCutlineSnapshot, findCutlines, recentCutlineRounds, normalizeScoringRow, buildScoringSnapshot,
  findScoring, groupScoring, qualificationScore, majorScore, majorKey, CUTLINE_NOTE,
} from '../js/scoring.js';
import { scoringMarkup } from '../js/scoring-view.js';
import { main as fetchScoring, D6_URL } from '../scripts/fetch-scoring.mjs';
import { createAgentTools } from '../js/agent-tools.js';
import { adviceCatalog } from '../js/advice.js';
import { createDataStore } from '../js/data.js';
import { createCatalog } from '../js/logic.js';

const csv = '﻿모집년도,회차,군사특기,군사특기명,입영부대,커트라인점수\r\n2025,1,171.101,전술통신장비운용/정비,육군훈련소,60\r\n2025,2,171.101,전술통신장비운용/정비,육군훈련소,62\r\n2025,2,171.101,전술통신장비운용/정비,"3사단, 본부",58\r\n2024,9,171.101,전술통신장비운용/정비,육군훈련소,55\r\n';
const army = { 군: '육군', 특기코드: '171.101', 특기명: '전술통신장비운용/정비' };

test('cutline CSV keeps quoted commas, checks the header and groups the newest round first', () => {
  assert.deepEqual(parseCsv('a,"b,c","d""e"\n1,2,3'), [['a', 'b,c', 'd"e'], ['1', '2', '3']]);
  assert.throws(() => parseCutlineCsv('년도,회차\n2025,1'), /열 이름/);
  const snap = buildCutlineSnapshot(parseCutlineCsv(csv), { fetchedAt: '2026-12-16T00:00:00Z', fileUpdatedAt: '2026-08-24' });
  assert.deepEqual(snap.meta.years, ['2024', '2025']);
  const entry = findCutlines(snap, army);
  assert.deepEqual(entry.rows[0], ['2025', '2', '3사단, 본부', '58']);
  const rounds = recentCutlineRounds(entry, 2);
  assert.deepEqual(rounds.map(r => `${r.년도}-${r.회차}:${r.rows.length}`), ['2025-2:2', '2025-1:1']);
  // 육군만, 코드와 이름이 모두 같을 때만 연결한다.
  assert.equal(findCutlines(snap, { ...army, 군: '해군' }), null);
  assert.equal(findCutlines(snap, { ...army, 특기명: '전술통신장비운용' }), null);
});

const d6 = (over = {}) => normalizeScoringRow({
  gunGbnm: '육군', gsteukgiCd: '171.101', gsteukgiNm: '전술통신장비운용/정비', mojipYy: '2027', mojipTms: '1', mjiljeongNo: '15700',
  bjgijunGbnm: '자격면허', bjgjsangseNm: '국가기술자격', bjgijunDgnm: '기능사급', jjgwanryeonScor: '40', gjgwanryeonScor: '30', ...over,
});
const rows = [
  d6(), d6(), d6({ bjgijunDgnm: '기사급이상', jjgwanryeonScor: '50', gjgwanryeonScor: '40' }),
  d6({ bjgijunGbnm: '전공', bjgjsangseNm: '4년제대학이상', bjgijunDgnm: '2년수료/졸업', jjgwanryeonScor: '32', gjgwanryeonScor: '' }),
  d6({ bjgijunGbnm: '유급지원병전공점수', bjgjsangseNm: '4년제대학 졸업', bjgijunDgnm: '24개월이상', jjgwanryeonScor: '40', gjgwanryeonScor: '40' }),
  d6({ bjgijunGbnm: '출결', bjgjsangseNm: '0일', bjgijunDgnm: '', jjgwanryeonScor: '5', gjgwanryeonScor: '5' }),
  d6({ mojipTms: '12', mojipYy: '2026', jjgwanryeonScor: '99' }), // 예전 회차는 버린다
];

const armySnap = () => buildScoringSnapshot(rows, '2026-12-16T00:00:00Z').육군;
test('D6 snapshot keeps only the newest round per specialty, per branch, sharing identical tables', () => {
  const byBranch = buildScoringSnapshot([...rows, d6({ gsteukgiCd: '171.104', gsteukgiNm: '이동통신장비운용/정비' }), d6({ gunGbnm: '해군', gsteukgiCd: 'X1' })], '2026-12-16T00:00:00Z');
  assert.deepEqual(Object.keys(byBranch).sort(), ['육군', '해군']);
  const snap = byBranch.육군;
  assert.equal(snap.rules.length, 2);
  assert.equal(snap.tables.length, 2);
  const rule = findScoring(snap, army);
  assert.equal(`${rule.년도}-${rule.회차}`, '2027-1');
  assert.equal(rule.items.length, 5);
  assert.deepEqual(rule.items.find(i => i[0] === '전공'), ['전공', '4년제대학이상', '2년수료/졸업', '32', '']);
  assert(!JSON.stringify(snap).includes('99'));
  assert.equal(findScoring(snap, { ...army, 특기명: '다른 이름' }), null);
});

test('army attendance is shown as retired and never counted; other branches keep it', () => {
  const rule = findScoring(armySnap(), army);
  const groups = groupScoring(rule);
  assert.deepEqual(groups.map(g => g.구분), ['자격면허', '전공', '유급지원병전공점수', '출결']);
  assert.equal(groups.find(g => g.구분 === '유급지원병전공점수').main, false);
  assert.match(groups.find(g => g.구분 === '출결').retired, /25\.12\.30/);
  assert.equal(groupScoring({ ...rule, 군: '해군' }).find(g => g.구분 === '출결').retired, null);
});

test('my qualification cell is read from the official table by relation and grade, highest one only', () => {
  const rule = findScoring(armySnap(), army);
  const links = [
    { name: '전자기능사', type: '자격', relation: '간접', grade: '기능사급' },
    { name: '정보통신기사', type: '자격', relation: '직접', grade: '기사급이상' },
    { name: '전자공학과', type: '전공', relation: '직접', grade: ' ' },
    { name: '이상한등급', type: '자격', relation: '직접', grade: '없는등급' },
  ];
  assert.deepEqual(qualificationScore(rule, links), { score: 50, name: '정보통신기사', type: '자격', relation: '직접', grade: '기사급이상', 구분: '자격면허' });
  assert.equal(qualificationScore(rule, links.slice(0, 1)).score, 30);
  assert.equal(qualificationScore(rule, links.slice(2)), null);
  assert.equal(qualificationScore(rule, []), null);
});

test('major cell needs a linked major and a chosen school row; an empty indirect cell reads the same row', () => {
  const rule = findScoring(armySnap(), army);
  const key = majorKey({ 상세: '4년제대학이상', 등급: '2년수료/졸업' });
  const major = [{ name: '전자공학과', type: '전공', relation: '간접', grade: ' ' }];
  assert.equal(majorScore(rule, key, major).score, 32);
  assert.equal(majorScore(rule, key, []).reason, 'no-major');
  assert.equal(majorScore(rule, '', major).reason, 'no-row');
});

test('detail panel shows official numbers with sources and the old-rule note, and never judges', () => {
  const data = {
    scoring: armySnap(),
    cutlines: buildCutlineSnapshot(parseCutlineCsv(csv), { source: 'https://www.data.go.kr/data/15130030/fileData.do', fetchedAt: '2026-12-16T00:00:00Z', fileUpdatedAt: '2026-08-24' }),
  };
  const links = [{ name: '전자기능사', type: '자격', relation: '직접', grade: '기능사급' }, { name: '전자공학과', type: '전공', relation: '직접', grade: ' ' }];
  const html = scoringMarkup(army, data, links, true, '4년제대학이상|2년수료/졸업');
  assert.match(html, /전자기능사 · 직접 관련 · 기능사급 → <strong>40점/);
  assert.match(html, /전자공학과 · 직접 관련 · 4년제대학이상 2년수료\/졸업 → <strong>32점/);
  assert.match(html, /두 칸을 더하면 <strong>72점<\/strong>이에요\(가산점 제외\)/);
  assert.match(html, /<option value="4년제대학이상\|2년수료\/졸업" selected>/);
  assert.match(html, /유급지원병전공점수 표 보기/);
  assert.match(scoringMarkup(army, data, links, true), /학교·학년을 고르면/);
  assert(html.includes(CUTLINE_NOTE.replaceAll("'", "&#39;")));
  assert(html.includes('3사단, 본부 <strong>58점'));
  assert(html.includes('지금은 쓰지 않는 항목 1개'));
  assert(html.includes('data.go.kr/data/3066490') && html.includes('data.go.kr/data/15130030'));
  assert.doesNotMatch(html, /합격할|합격 가능성이 (높|낮)|유리|불리/);
  // 프로필이 비었거나 불러오는 중이면 그렇게 말한다.
  assert.match(scoringMarkup(army, data, [], false), /전공·자격증·면허를 담으면/);
  assert.match(scoringMarkup(army, data, null, true), /불러오는 중/);
  // 자료가 없으면 군별 병무청 안내로 보낸다.
  assert.match(scoringMarkup({ 군: '공군', 특기코드: '1', 특기명: 'x' }, data, [], false), /찾지 못했어요[\s\S]*mma0000465/);
  // HTML은 이스케이프된다.
  const evil = { scoring: null, cutlines: buildCutlineSnapshot(parseCutlineCsv(csv.replace('육군훈련소,60', '<img src=x>,60')), {}) };
  assert(!scoringMarkup(army, evil, [], false).includes('<img'));
});

test('fetch-scoring writes what it can, hides the key, and reports the gateway reason', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scoring-'));
  await mkdir(join(root, 'data'), { recursive: true });
  const key = 'SECRET+KEY/==';
  const bytes = new TextEncoder().encode(csv);
  const fetchImpl = async (url, init) => {
    const href = String(url);
    if (href.startsWith(D6_URL)) return new Response(`<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</errMsg><returnAuthMsg>등록되지 않은 서비스키 ${key}</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>`, { status: 403 });
    if (href.includes('selectFileDataDownload')) {
      assert.equal(init.method, 'POST');
      return new Response(JSON.stringify({ status: true, atchFileId: 'FILE_000000000000001', fileDetailSn: '1', dataSetFileDetailInfo: { dataNm: '합격선', updtDt: '2026-08-24 17:46:13.000' } }));
    }
    if (href.includes('fileDownload.do?atchFileId=FILE_000000000000001')) return new Response(bytes);
    throw new Error(`unexpected ${href}`);
  };
  const logs = [];
  const result = await fetchScoring([], { root, env: { DATA_GO_KR_KEY: key }, fetchImpl, log: line => logs.push(line) }).catch(e => e);
  // 행이 100개 미만이면 실패로 본다(파일이 잘렸을 때 대비) → 이 작은 예시는 실패해야 한다.
  assert.equal(result.failures.length, 2);
  assert.match(result.failures[0], /등록되지 않은 서비스키/);
  assert(!logs.join('\n').includes(key) && !result.failures.join('\n').includes(key));
  assert.match(result.failures[1], /행이 너무 적어요: 4/);
});

test('the committed cutline copy is the official file and links to current specialties', async () => {
  const snap = JSON.parse(await readFile(new URL('../data/cutlines.json', import.meta.url), 'utf8'));
  const d1 = JSON.parse(await readFile(new URL('../data/specialties.json', import.meta.url), 'utf8'));
  assert.equal(snap.meta.source, 'https://www.data.go.kr/data/15130030/fileData.do');
  assert(snap.meta.rowCount >= 2000);
  const linked = snap.cutlines.filter(c => d1.specialties.some(s => s.군 === '육군' && s.특기코드 === c.특기코드 && s.특기명 === c.특기명));
  assert(linked.length >= 100, `${linked.length}`);
  for (const c of snap.cutlines) for (const r of c.rows) assert(/^\d{4}$/.test(r[0]) && /^\d+$/.test(r[1]) && /^\d+(\.\d+)?$/.test(r[3]), JSON.stringify(r));
});

test('Mimi can read the cutline copy for a specialty, with the old-rule note and no judgement', async () => {
  const load = path => readFile(new URL(`../data/${path}`, import.meta.url), 'utf8').then(JSON.parse);
  const [d1, manifest, report] = await Promise.all(['specialties.json', 'eligibility/index.json', 'join-report.json'].map(load));
  const positions = createCatalog(d1, manifest, report);
  const tools = createAgentTools({ d1, manifest, positions, store: createDataStore(load), profile: () => ({ branch: '육군', selected: [] }) }, adviceCatalog(d1, positions));
  const found = tools.preload('육군 전술통신장비운용/정비 합격선 알려줘')['질문에 나온 특기'][0];
  const out = await tools.run('get_specialty_details', { refs: [found.ref], topics: ['배점·합격선'] });
  const text = JSON.stringify(out);
  assert(text.includes('지난 1차 합격선(육군 기술행정병)'), text.slice(0, 400));
  assert(text.includes(CUTLINE_NOTE));
  assert.match(text, /견줘 합격·불합격/);
  assert([...tools.values.values()].some(v => /^\d+점$/.test(v.value)));
});

// 병무청 누리집 '육군 기술행정병 평가요소 및 배점기준'(2026-12-16 확인)과 API 사본을 대조한다.
// 자동 갱신은 검사(npm test)를 통과해야 반영되므로, 병무청이 API를 바꾸면 여기서 멈추고 사람이 확인한다.
test('army technical-administration table in the D6 copy matches the MMA website rules (checked 2026-12-16)', async () => {
  const snap = JSON.parse(await readFile(new URL('../data/scoring/육군.json', import.meta.url), 'utf8'));
  const d1 = JSON.parse(await readFile(new URL('../data/specialties.json', import.meta.url), 'utf8'));
  const rule = findScoring(snap, army);
  assert(rule, '전술통신장비운용/정비 배점표가 있어야 함');
  const groups = groupScoring(rule);
  // 누리집: 출결('25.12.30. 접수부터 제외)·면접 항목은 없어야 한다.
  assert(!groups.some(g => /출결|결석|면접/.test(g.구분)), groups.map(g => g.구분).join(','));
  const qual = Object.fromEntries(groups.find(g => g.구분 === '자격면허').rows.map(r => [r.상세, [r.직접, r.간접]]));
  assert.deepEqual([qual.기사급이상, qual.산업기사급, qual.기능사급, qual.일반면허공인], [['50', '40'], ['45', '35'], ['40', '30'], ['30', '25']]);
  const major = Object.fromEntries(groups.find(g => g.구분 === '전공').rows.map(r => [`${r.상세}|${r.등급}`, r.직접]));
  for (const [key, score] of [['4년제대학이상|4년수료/졸업', '40'], ['4년제대학이상|4년재학/휴학/퇴학', '38'], ['4년제대학이상|1년재학/휴학/퇴학', '26'],
    ['3년제대학이상|3년수료/졸업', '40'], ['2년제대학이상|2년수료/졸업', '36'], ['고등학교이상|3년수료/졸업', '34']]) assert.equal(major[key], score, key);
  // 사본의 군사특기는 대부분 현재 군사특기 정보(D1)와 군·코드·이름이 같다.
  const all = [];
  for (const b of ['육군', '해군', '공군', '해병']) all.push(...JSON.parse(await readFile(new URL(`../data/scoring/${b}.json`, import.meta.url), 'utf8')).rules);
  const linked = all.filter(r => d1.specialties.some(s => s.군 === r.군 && s.특기코드 === r.특기코드 && s.특기명 === r.특기명));
  assert(linked.length >= 200, `${linked.length}`);
});
