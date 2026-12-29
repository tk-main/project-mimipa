import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { finalizeAgentAnswer, fixParticle, retryNote, runAgent, renderAgentAnswer } from '../js/agent.js';
import { createAgentTools } from '../js/agent-tools.js';
import { adviceCatalog } from '../js/advice.js';
import { createDataStore } from '../js/data.js';
import { createCatalog } from '../js/logic.js';
import { createRelay } from '../relay/worker.mjs';
import { AGENT_PROMPT, AGENT_TOOLS, validAgentPayload } from '../relay/agent.mjs';

// 실제 값(개수·날짜)을 확인하는 테스트라 2026-11-30 사본을 고정해 쓴다. data/는 자동 갱신으로 바뀐다(docs/05 '자동 갱신').
const load = path => readFile(new URL(`./fixtures/data-2026-11-30/${path}`, import.meta.url), 'utf8').then(JSON.parse);
const [d1, manifest, report] = await Promise.all(['specialties.json', 'eligibility/index.json', 'join-report.json'].map(load));
const positions = createCatalog(d1, manifest, report);
const catalog = adviceCatalog(d1, positions);
const statusData = { fetchedAt: '2026-12-12T05:00:00Z', rows: [{ 년도: '2026', 회차: '12', 접수시작: '20261101', 접수종료: '20261105', 모집인원: '30', 접수인원: '95', 지원율: '3.2' }] };
const context = (extra = {}) => ({ d1, manifest, positions, store: createDataStore(load), profile: () => ({ branch: '육군', selected: [] }), loadStatus: async () => statusData, ...extra });

const entry = (id, value, label = '항목') => [id, { id, label, value, meta: { source: 'https://www.data.go.kr/data/3066488/openapi.do', fetchedAt: '2026-11-29T15:43:56.737Z' } }];
const values = new Map([entry('v1', '2026년 9월 30일 14:00', '접수 시작'), entry('v2', '83개', '연결 특기 수'), entry('v3', '2027년 1월', '입영 시작 월'), entry('v4', '3.2', '지원율')]);

test('placeholders are filled with official values and Korean particles follow the final sound', () => {
  const result = finalizeAgentAnswer('**사이버작전병** 접수는 {v1}가 시작이에요. 연결 특기는 {{v2}}이에요. 입영은 [v3]부터예요.', { values });
  assert.equal(result.plain, '사이버작전병 접수는 2026년 9월 30일 14:00가 시작이에요. 연결 특기는 83개예요. 입영은 2027년 1월부터예요.');
  assert.match(result.html, /<strong>사이버작전병<\/strong>/);
  assert.match(result.html, /<span class="fact-value" title="접수 시작">2026년 9월 30일 14:00<\/span>/);
  assert.deepEqual(result.used.map(v => v.id), ['v1', 'v2', 'v3']);
  for (const [value, particle, expected] of [['83개', '이', '가'], ['2027년 1월', '는', '은'], ['3.2', '을', '를'], ['1', '으로', '로'],
    ['2026년', '로', '으로'], ['10', '가', '이'], ['14:30', '는', '은'], ['예정', '이에요', '이에요'], ['Y', '이', '이']]) {
    assert.equal(fixParticle(value, particle), expected, `${value}+${particle}`);
  }
});

test('a unit the value already has is not repeated after the placeholder', () => {
  const units = new Map([entry('v1', '157개'), entry('v2', '2027년 1월'), entry('v3', '30명'), entry('v4', '12')]);
  assert.equal(finalizeAgentAnswer('연결된 군사특기는 {v1}개예요. 입영은 {v2}월이고 모집은 {v3}명이에요.', { values: units }).plain,
    '연결된 군사특기는 157개예요. 입영은 2027년 1월이고 모집은 30명이에요.');
  assert.equal(finalizeAgentAnswer('후보로 {v1}개가 있어요. 이번은 {v4}회차예요.', { values: units }).plain, '후보로 157개가 있어요. 이번은 12회차예요.');
});

test('only problem sentences are removed: invented numbers, unknown ids, links and pass predictions', () => {
  const raw = [
    '사이버작전병 접수는 {v1}에 시작해요.',
    '지난해에는 1500명이 지원했어요.',
    '마감은 {v9}이에요.',
    '자세한 건 https://www.mma.go.kr 에서 보세요.',
    '지원율이 {v4}라서 합격하기 쉬워요.',
    '경쟁이 치열한 편이에요.',
    '- K239포병도 함께 살펴보세요.',
    '9월 30일에 시작하니 미리 준비해 보세요.',
    '세 개 정도 골라 비교함에 담아 보세요.',
  ].join('\n');
  const result = finalizeAgentAnswer(raw, { values, names: new Set(['K239포병']) });
  assert.equal(result.plain, '사이버작전병 접수는 2026년 9월 30일 14:00에 시작해요.\n- K239포병도 함께 살펴보세요.\n9월 30일에 시작하니 미리 준비해 보세요.');
  assert.equal(result.dropped, 6);
  assert.match(result.html, /<ul><li>K239포병도/);
  // 모델이 답변에 적은 특기 ref는 괄호째 지운다.
  assert.equal(finalizeAgentAnswer('- **전자계산** ({s2})\n- **공군 정보보호병({s5})**: 면접이 있어요.', { values }).plain, '- 전자계산\n- 공군 정보보호병: 면접이 있어요.');
  // 남는 문장이 없으면 실패로 보고 기존 방식으로 넘긴다.
  assert.equal(finalizeAgentAnswer('합격 가능성이 높아요. 1500명이에요.', { values }), null);
  assert.equal(finalizeAgentAnswer('', { values }), null);
  // 질문에 사용자가 직접 쓴 숫자는 다시 말해도 된다.
  assert.ok(finalizeAgentAnswer('20살이라고 하셨는데, 연령 조건은 공고에서 확인해 보세요.', { values, question: '저 20살인데요' }));
  // 업무 설명은 지어내지 않는다. 공식 안내로 돌리는 문장은 남긴다.
  assert.equal(finalizeAgentAnswer('정보보호병은 네트워크 보안 업무를 수행해요. 하는 일은 병무청 공식 안내에서 확인해 보세요.', { values }).plain, '하는 일은 병무청 공식 안내에서 확인해 보세요.');
  // '합격 여부는 미리 알 수 없어요' 같은 선 긋기는 남긴다.
  assert.ok(finalizeAgentAnswer('합격 여부는 미리 알 수 없지만, 접수는 {v1}에 시작해요.', { values }));
  // 지난회차 합격점수를 공식 안내로 돌리는 문장은 남긴다.
  assert.ok(finalizeAgentAnswer('지난회차 합격점수는 공식 게시판에서 확인해 보세요.', { values }));
});

test('tools read the official copies and register numeric values as placeholders', async () => {
  const tools = createAgentTools(context(), catalog);
  const preload = tools.preload('육군 사이버작전병 면접 있어?');
  const found = preload['질문에 나온 특기'][0];
  assert.equal(found.특기명, '사이버작전병');
  assert.equal(found.요약.면접, '없음');
  assert.equal(found.요약.일정['접수 시작'].값, '2026년 9월 30일 14:00');
  assert.equal(tools.values.get(found.요약.일정['접수 시작'].id).label, '육군 사이버작전병 · 접수 시작');

  const search = await tools.run('search_specialties', { query: '사이버' });
  assert.ok(search.결과.length <= 8 && search.결과.every(r => r.특기명.includes('사이버')));
  const details = await tools.run('get_specialty_details', { refs: [found.ref], topics: ['선발조건', '신체조건', '접수현황', '전공자격'] });
  const info = details.특기[0];
  assert.equal(info.선발조건.연령.값, '18세 이상 28세 이하');
  assert.equal(info.신체조건['나안시력 좌'], '자료에 없음');
  assert.equal(info.접수현황.회차별[0].지원율.값, '3.2');
  assert.match(info.접수현황.주의, /합격 가능성을 뜻하지 않아요/);
  assert.equal(info.전공자격.자격['연결된 수'].값, '4개');
  assert.deepEqual(await tools.run('get_specialty_details', { refs: ['s999'], topics: ['일정'] }), { 특기: [{ ref: 's999', 오류: '모르는 ref예요. search_specialties로 먼저 찾으세요.' }] });

  const byName = await tools.run('find_specialties_by_qualification', { name: '컴퓨터공학', branch: '육군' });
  assert.equal(byName.공식이름, '컴퓨터공학');
  assert.equal(byName.군별[0]['연결된 군사특기 수'].값, '83개');
  const vague = await tools.run('find_specialties_by_qualification', { name: '정보' });
  assert.ok(vague.후보.length > 1);

  assert.deepEqual(await tools.run('my_profile', {}), { 프로필: '비어 있음', 안내: '내 프로필 화면에서 전공·자격·면허를 담으면 맞춤으로 찾아 줄 수 있어요.' });
  await tools.run('official_guide', { topic: '제출서류' });
  assert.ok([...tools.links.values()].includes('병무청 모집안내·지원절차'));
  assert.deepEqual(await tools.run('nope', {}), { 오류: '없는 도구예요.' });
  // 숫자가 든 공식 이름(K239포병 등)은 문장 검사에서 숫자로 보지 않는다.
  assert.ok(tools.names.has('K239포병'));
});

test('agent loop runs tools in the app, echoes model parts with signatures and forces an answer on the last round', async () => {
  const tools = createAgentTools(context(), catalog);
  const sent = [];
  const replies = [
    { parts: [{ functionCall: { name: 'search_specialties', args: { query: '정보보호병', branch: '공군' } }, thoughtSignature: 'sig-1' }] },
    { parts: [{ text: '공군 정보보호병 자료 내 최신 회차 접수는 {v1}에 시작했어요. 면접 여부는 공고에서도 확인해 보세요.' }] },
  ];
  const fetcher = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return Response.json(replies[sent.length - 1]); };
  const progress = [];
  const result = await runAgent({ question: '공군 정보보호병 언제 접수해?', tools, url: '/api/answer?agent=1', fetcher, onProgress: lines => progress.push(...lines) });
  assert.equal(sent.length, 2);
  assert.equal(sent[0].url, '/api/answer?agent=1');
  assert.equal(sent[0].body.mode, 'agent');
  assert.match(sent[0].body.contents[0].parts[0].text, /^\[질문\]\n공군 정보보호병 언제 접수해\?/);
  assert.match(sent[0].body.contents[0].parts[0].text, /\[앱이 미리 찾은 자료\]/);
  assert.deepEqual(sent[1].body.contents[1], { role: 'model', parts: replies[0].parts });
  assert.equal(sent[1].body.contents[2].parts[0].functionResponse.name, 'search_specialties');
  assert.ok(sent[1].body.contents[2].parts[0].functionResponse.response.결과);
  assert.deepEqual(progress, ['‘정보보호병’ 군사특기를 찾고 있어요']);
  assert.equal(result.rounds, 2);
  assert.match(result.plain, /^공군 정보보호병 자료 내 최신 회차 접수는 \d{4}년/);
  const html = renderAgentAnswer(result, { tools, mentioned: tools.mentioned(result.plain) });
  assert.match(html, /공군 정보보호병 상세 보기/);
  assert.doesNotMatch(html, /(육군|해군) 정보보호병 상세 보기/);
  assert.match(html, /답변에 넣은 공식 값 1개/);

  // 계속 도구만 부르면 마지막 차례에 final=true를 보내고, 그래도 글이 없으면 실패로 본다.
  const finals = [];
  const looping = async (_, init) => { const body = JSON.parse(init.body); finals.push(body.final);
    return Response.json({ parts: [{ functionCall: { name: 'official_guide', args: { topic: '모집계획' } } }] }); };
  assert.equal(await runAgent({ question: '모집 계획', tools: createAgentTools(context(), catalog), url: '/x', fetcher: looping }), null);
  assert.deepEqual(finals, [false, false, false, true]);
  // 중계 실패·시간 초과는 null(기존 방식으로 넘어감).
  assert.equal(await runAgent({ question: '질문', tools, url: '/x', fetcher: async () => new Response(null, { status: 429 }) }), null);
  assert.equal(await runAgent({ question: '질문', tools, url: '/x', timeout: 1600, fetcher: () => new Promise(() => {}) }), null);
  assert.equal(await runAgent({ question: '질문', tools, url: '' }), null);
});

const origin = 'https://example.test';
const env = { ALLOWED_ORIGINS: origin, LLM_API_KEY: 'mock-only' };
const agentBody = { mode: 'agent', contents: [{ role: 'user', parts: [{ text: '[질문]\n사이버작전병 면접 있어?' }] }] };
const agentRequest = (body, path = '/api/answer?agent=1', headers = {}) => new Request(origin + path, {
  method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), duplex: 'half' });

test('relay agent mode sends the server-side prompt and tools, and returns only clean parts', async () => {
  let upstream;
  const handle = createRelay(async (url, init) => {
    upstream = { url, body: JSON.parse(init.body) };
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [
      { thought: true, text: '생각 요약' },
      { functionCall: { name: 'search_specialties', args: { query: '사이버' }, id: 'c1' }, thoughtSignature: 'sig' },
      { functionCall: { name: 'delete_everything', args: {} } },
    ] } }] });
  });
  const res = await handle(agentRequest({ ...agentBody, systemInstruction: 'override' }), env);
  assert.equal(res.status, 400); // 모르는 필드는 거절
  const ok = await handle(agentRequest({ ...agentBody, final: true }), env);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { parts: [{ functionCall: { name: 'search_specialties', args: { query: '사이버' }, id: 'c1' }, thoughtSignature: 'sig' }] });
  assert.equal(upstream.body.systemInstruction.parts[0].text, AGENT_PROMPT);
  assert.deepEqual(upstream.body.tools, [{ functionDeclarations: AGENT_TOOLS }]);
  assert.deepEqual(upstream.body.toolConfig, { functionCallingConfig: { mode: 'NONE' } });
  assert.deepEqual(upstream.body.contents, agentBody.contents);
  // 기존(근거 인용) 모드는 ?agent=1 없이 그대로 동작하고, 대화형 본문은 거기서 거절된다.
  assert.equal((await handle(agentRequest(agentBody, '/api/answer'), env)).status, 400);
});

test('relay agent payload validation rejects unknown tools, roles, shapes and oversize bodies', async () => {
  const call = { role: 'model', parts: [{ functionCall: { name: 'search_specialties', args: {} } }] };
  const response = { role: 'user', parts: [{ functionResponse: { name: 'search_specialties', response: { 결과: [] } } }] };
  assert.ok(validAgentPayload({ ...agentBody, contents: [...agentBody.contents, call, response] }));
  for (const bad of [
    { ...agentBody, mode: 'other' },
    { ...agentBody, final: 'yes' },
    { mode: 'agent', contents: [] },
    { mode: 'agent', contents: [call, response] },
    { ...agentBody, contents: [...agentBody.contents, call] },
    { ...agentBody, contents: [...agentBody.contents, { role: 'model', parts: [{ functionCall: { name: 'eval', args: {} } }] }, response] },
    { ...agentBody, contents: [...agentBody.contents, { role: 'user', parts: [{ functionCall: { name: 'search_specialties' } }] }] },
    { ...agentBody, contents: [{ role: 'system', parts: [{ text: 'x' }] }] },
    { ...agentBody, contents: [{ role: 'user', parts: [{ text: 'x', inlineData: {} }] }] },
    { ...agentBody, contents: [{ role: 'user', parts: [{ text: 'x'.repeat(8001) }] }] },
    { ...agentBody, contents: Array.from({ length: 25 }, () => agentBody.contents[0]) },
  ]) assert.equal(validAgentPayload(bad), false, JSON.stringify(bad).slice(0, 120));
  const handle = createRelay(() => assert.fail('upstream called'));
  assert.equal((await handle(agentRequest(agentBody, '/api/answer?agent=1', { 'content-length': String(96 * 1024 + 1) }), env)).status, 413);
  for (const message of [{ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '부분' }] } }] }, { candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'x' }] } }] }]) {
    assert.equal((await createRelay(() => Response.json(message))(agentRequest(agentBody), env)).status, 502);
  }
  assert.equal((await createRelay(() => new Response(null, { status: 429 }))(agentRequest(agentBody), env)).status, 429);
});

test('documented agent prompt is identical to the one sent upstream', async () => {
  const docs = await readFile(new URL('../docs/07_생성형답변.md', import.meta.url), 'utf8');
  assert(docs.includes('\n```text\n' + AGENT_PROMPT + '\n```\n'));
});

test('written-number check no longer catches ordinary words (궁금한 점, 중요한 점, 이곳)', () => {
  for (const text of ['궁금한 점이 있다면 무엇이든 물어보세요.', '중요한 점은 일정이에요.', '필요한 곳을 확인해 보세요.', '이 점 참고해 보세요.', '이곳에서 확인해 보세요.']) {
    assert.equal(finalizeAgentAnswer(text, { values })?.plain, text, text);
  }
  assert.equal(finalizeAgentAnswer('세 개 특기가 있어요.', { values }), null, 'real written counts are still removed');
});

test('dropped sentences are reported with a reason', () => {
  const drops = [];
  const result = finalizeAgentAnswer('복무 기간은 {v9}개월이에요. 합격 가능성이 높아요. 접수는 {v1}에 시작해요.', { values, onDrop: (sentence, reason) => drops.push({ sentence, reason }) });
  assert.equal(result.plain, '접수는 2026년 9월 30일 14:00에 시작해요.');
  assert.deepEqual(drops, [{ sentence: '복무 기간은 {v9}개월이에요.', reason: 'placeholder' }, { sentence: '합격 가능성이 높아요.', reason: 'forbidden' }]);
});

test('an answer written with placeholders it never received is retried once, and the trace records it', async () => {
  const tools = createAgentTools(context(), catalog);
  const sent = [];
  const replies = [
    { parts: [{ text: '복무 기간은 육군 {v1}개월, 해군 {v2}개월이에요.' }] },
    { parts: [{ text: '복무 기간 자료는 앱에 없어요. 병무청 공식 안내에서 확인해 보세요.' }] },
  ];
  const fetcher = async (url, init) => { sent.push(JSON.parse(init.body)); return Response.json(replies[sent.length - 1]); };
  const trace = {};
  const result = await runAgent({ question: '복무기간 알려줘', tools, url: '/x', fetcher, trace });
  assert.equal(sent.length, 2);
  const note = sent[1].contents.at(-1).parts[0].text;
  assert.match(note, /^\[앱 안내\]/);
  assert.match(note, /받지 않은 자리표시/);
  assert.equal(sent[1].contents.at(-2).role, 'model');
  assert.ok(validAgentPayload(sent[1]), 'the retry request passes the relay check');
  assert.equal(result.plain, '복무 기간 자료는 앱에 없어요. 병무청 공식 안내에서 확인해 보세요.');
  assert.equal(trace.outcome, 'answer');
  assert.equal(trace.retried, true);
  assert.equal(trace.drops.length, 1);
  assert.match(trace.raw, /^복무 기간은 육군 \{v1\}개월.*\n\n--- 다시 쓴 답 ---\n복무 기간 자료는/s);

  // 다시 써도 걸리면 실패(filtered)로 끝나고, 다시 쓰기는 한 번뿐이다.
  const stubborn = [];
  const failTrace = {};
  assert.equal(await runAgent({ question: '복무기간', tools, url: '/x', trace: failTrace,
    fetcher: async (_, init) => { stubborn.push(1); return Response.json({ parts: [{ text: '육군은 {v7}개월이에요.' }] }); } }), null);
  assert.equal(stubborn.length, 2);
  assert.equal(failTrace.outcome, 'filtered');

  // 중계 실패는 상태 코드를 남긴다.
  const errTrace = {};
  await runAgent({ question: '질문', tools, url: '/x', trace: errTrace, fetcher: async () => new Response(null, { status: 429 }) });
  assert.deepEqual([errTrace.outcome, errTrace.status], ['error', 429]);
});

test('a specialty ref used as a value ({s1}예요) drops that sentence instead of leaving a broken one', () => {
  const drops = [];
  const result = finalizeAgentAnswer('육군 정보보호병은 면접이 {v1} 기준 {s1}예요. 연간 모집은 [s1]이에요. 공군 정보보호병({s2})도 볼까요?', { values, onDrop: (s, reason) => drops.push(reason) });
  assert.equal(result.plain, '공군 정보보호병도 볼까요?');
  assert.deepEqual(drops, ['placeholder', 'placeholder']);
});

test('schedules tell the model whether the round is already closed, so past dates are not read as upcoming', async () => {
  const { roundPhase } = await import('../js/agent-tools.js');
  const s = '2026-09-30T14:00:00+09:00', e = '2026-10-07T14:00:00+09:00';
  assert.equal(roundPhase(s, e, Date.parse('2026-12-13T00:00:00Z')), '마감(지난 회차)');
  assert.equal(roundPhase(s, e, Date.parse('2026-10-01T00:00:00Z')), '접수 중');
  assert.equal(roundPhase(s, e, Date.parse('2026-09-01T00:00:00Z')), '접수 전');
  assert.equal(roundPhase('', e), '');
  const later = createAgentTools(context({ now: () => Date.parse('2030-01-01T00:00:00Z') }), catalog);
  const found = later.preload('육군 정보보호병 접수 언제야?')['질문에 나온 특기'][0];
  const rows = [found.요약.일정].flat();
  assert(rows.every(row => row['접수 상태'] === '마감(지난 회차)'), JSON.stringify(rows));
  const status = await later.run('get_specialty_details', { refs: [found.ref], topics: ['접수현황'] });
  assert.equal(JSON.stringify(status).includes('마감(지난 회차)'), true, JSON.stringify(status).slice(0, 300));
});

test('retry note quotes the dropped sentence and explains specialty refs', () => {
  const note = retryNote([{ sentence: '육군 정보보호병 면접은 {s1} 면접 값이고요.', reason: 'placeholder' }]);
  assert.match(note, /빠진 문장: "육군 정보보호병 면접은 \{s1\} 면접 값이고요\."/);
  assert.match(note, /특기 ref는 값이 아니라서/);
  assert.doesNotMatch(retryNote([{ sentence: '1500명이에요.', reason: 'number' }]), /특기 ref/);
});
