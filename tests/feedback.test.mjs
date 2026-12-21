import test from 'node:test';
import assert from 'node:assert/strict';
import { createFeedback, issueTarget, plainMarkdown, DEFAULT_REPO, feedbackIssues, clientContext, serverContext, PER_IP_PER_WINDOW, IP_WINDOW_MS } from '../relay/feedback.mjs';
import { pageName, errorMessage, deviceKind, browserName, collectContext, buildPayload, isInviteUrl, TOPICS as PAGE_TOPICS, SITUATIONS as PAGE_SITUATIONS } from '../js/feedback.js';
import { TOPICS, SITUATIONS } from '../relay/feedback.mjs';

const TOKEN = 'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz';
const ORIGIN = 'https://project-mimipa.vercel.app';
const DEPLOY = { VERCEL_GIT_COMMIT_SHA: 'abcdef1234567890abcdef1234567890abcdef12', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_ENV: 'production', VERCEL_GIT_REPO_OWNER: 'tk-main', VERCEL_GIT_REPO_SLUG: 'project-mimipa' };
const env = (extra = {}) => ({ FEEDBACK_GITHUB_TOKEN: TOKEN, ALLOWED_ORIGINS: ORIGIN, CLIENT_IP: '1.2.3.4', ...DEPLOY, ...extra });
const post = (body, headers = {}) => new Request(`${ORIGIN}/api/feedback`, {
  method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const context = { route: '#/candidates', device: '휴대폰', viewport: '390x844', browser: 'Safari' };
const good = { message: '후보 목록 조건 줄이 헷갈려요', name: '친구', page: '후보 목록', context, website: '' };
function upstreamSpy(status = 201) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); return new Response(null, { status }); };
  return Object.assign(fn, { calls });
}

test('a fine-grained token enables the box; repo defaults to the private feedback repo', () => {
  assert.deepEqual(issueTarget({ FEEDBACK_GITHUB_TOKEN: ` ${TOKEN} ` }), { url: `https://api.github.com/repos/${DEFAULT_REPO}/issues`, token: TOKEN });
  assert.equal(issueTarget({ FEEDBACK_GITHUB_TOKEN: TOKEN, FEEDBACK_GITHUB_REPO: 'me/other' }).url, 'https://api.github.com/repos/me/other/issues');
  assert.equal(issueTarget({ FEEDBACK_GITHUB_TOKEN: TOKEN, FEEDBACK_GITHUB_REPO: '../../x' }), null);
  assert.equal(issueTarget({ FEEDBACK_GITHUB_TOKEN: 'nope' }), null);
  assert.equal(issueTarget({}), null);
});

test('GET reports whether the button should show, without leaking the address', async () => {
  const on = await createFeedback(upstreamSpy())(new Request(`${ORIGIN}/api/feedback`), env());
  assert.deepEqual(await on.json(), { enabled: true });
  const off = await createFeedback(upstreamSpy())(new Request(`${ORIGIN}/api/feedback`), env({ FEEDBACK_GITHUB_TOKEN: '' }));
  assert.deepEqual(await off.json(), { enabled: false });
});

test('feedback becomes an issue: escaped text, no mentions, sending state attached', async () => {
  const spy = upstreamSpy();
  const time = Date.parse('2026-12-12T10:23:00Z');
  const res = await createFeedback(spy, () => time)(post({ ...good, message: '@everyone 버튼이 *작아요*' }), env());
  assert.equal(res.status, 200);
  assert.equal(spy.calls.length, 1);
  assert.equal(spy.calls[0].url, `https://api.github.com/repos/${DEFAULT_REPO}/issues`);
  assert.equal(spy.calls[0].init.headers.authorization, `Bearer ${TOKEN}`);
  const body = JSON.parse(spy.calls[0].init.body);
  assert.equal(body.title, '[후보 목록] @\u200beveryone 버튼이 *작아요*');
  assert.equal(body.body, [
    '> @\u200beveryone 버튼이 \\*작아요\\*', '',
    '**보낸 사람**: 친구', '',
    '#### 보낸 때 상태(자동)',
    '- 화면: 후보 목록 (`#/candidates`)',
    '- 기기: 휴대폰 · 390×844 · Safari',
    `- 사이트 버전: [abcdef1 (main, 운영)](https://github.com/tk-main/project-mimipa/commit/${DEPLOY.VERCEL_GIT_COMMIT_SHA})`,
    '- 받은 시각: 2026-12-12 19:23 (한국시간)',
    '- 들어온 길: 일반 주소',
  ].join('\n'));
  assert(!body.body.includes('1.2.3.4'), 'no IP in the issue');
  assert.equal(plainMarkdown('[a](b) <i>'), '\\[a\\]\\(b\\) \\<i\\>');
  const long = feedbackIssues({ message: '가'.repeat(60) }).issues[0];
  assert.equal(long.title, `[기타] ${'가'.repeat(40)}…`);
});

test('client context only accepts known shapes; deploy info degrades gracefully', () => {
  assert.deepEqual(clientContext({ route: 'javascript:alert(1)', device: '<b>', viewport: '1e9x1', browser: 'Netscape' }), { route: '', device: '', viewport: '', browser: '' });
  assert.deepEqual(clientContext(null), { route: '', device: '', viewport: '', browser: '' });
  assert.equal(feedbackIssues({ message: '다섯 글자 이상', context: 'x' }).issues[0].text.includes('기기: 알 수 없음'), true);
  assert.equal(serverContext({}).version, '알 수 없음(로컬)');
  assert.equal(serverContext({ VERCEL_GIT_COMMIT_SHA: 'abcdef1234', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/x' }).version, 'abcdef1 (feat/x, 미리보기)');
  assert.equal(serverContext({ VERCEL_GIT_COMMIT_SHA: 'zzz' }).commitUrl, '');
});

test('rejects other sites, wrong types, bad lengths; honeypot is silently dropped', async () => {
  const spy = upstreamSpy();
  const handle = createFeedback(spy);
  assert.equal((await handle(post(good, { Origin: 'https://evil.example' }), env())).status, 403);
  assert.equal((await handle(post(good, { 'Content-Type': 'text/plain' }), env())).status, 415);
  assert.equal((await handle(post({ ...good, message: '짧음' }), env({ CLIENT_IP: 'a' }))).status, 400);
  assert.equal((await handle(post({ ...good, message: '가'.repeat(501) }), env({ CLIENT_IP: 'b' }))).status, 400);
  assert.equal((await handle(post({ ...good, name: '가'.repeat(21) }), env({ CLIENT_IP: 'c' }))).status, 400);
  assert.equal((await handle(post('x'.repeat(30000)), env({ CLIENT_IP: 'd' }))).status, 413);
  assert.equal((await handle(post({ ...good, website: 'http://spam' }), env({ CLIENT_IP: 'e' }))).status, 200);
  assert.equal((await handle(post(good), env({ FEEDBACK_GITHUB_TOKEN: '' }))).status, 503);
  assert.equal(spy.calls.length, 0);
});

test('rate limit: a few per IP per ten minutes, then resets', async () => {
  let time = 1_000_000;
  const handle = createFeedback(upstreamSpy(), () => time);
  for (let i = 0; i < PER_IP_PER_WINDOW; i++) assert.equal((await handle(post(good), env())).status, 200);
  assert.equal((await handle(post(good), env())).status, 429);
  assert.equal((await handle(post(good), env({ CLIENT_IP: '5.6.7.8' }))).status, 200, 'other people are not blocked');
  time += IP_WINDOW_MS;
  assert.equal((await handle(post(good), env())).status, 200);
});

test('GitHub failure becomes 502; unknown page names become 기타', async () => {
  assert.equal((await createFeedback(upstreamSpy(500))(post(good), env())).status, 502);
  assert.equal(feedbackIssues({ message: '다섯 글자 이상', page: '<script>' }).page, '기타');
  assert.equal(feedbackIssues({ message: '  \n  ' }), null);
});

test('dialog helpers: page names, device, browser, collected context', () => {
  assert.equal(pageName(''), '시작 화면');
  assert.equal(pageName('#/candidates'), '후보 목록');
  assert.equal(pageName('#/position/army-1'), '군사특기 상세');
  assert.equal(pageName('#/compare', true), '미미에게 묻기');
  assert.equal(pageName('#/unknown'), '기타');
  assert.match(errorMessage(429), /10분/);
  assert.equal(deviceKind(1280, false), 'PC');
  assert.equal(deviceKind(390, true), '휴대폰');
  assert.equal(deviceKind(820, true), '태블릿');
  assert.equal(browserName('Mozilla/5.0 (iPhone) AppleWebKit Version/18 Mobile Safari/604.1 KAKAOTALK 10.0'), '카카오톡');
  assert.equal(browserName('Mozilla/5.0 (Windows) Chrome/130 Safari/537 Edg/130'), 'Edge');
  assert.equal(browserName('Mozilla/5.0 (iPhone) Version/18 Mobile Safari/604.1'), 'Safari');
  assert.equal(browserName('Mozilla/5.0 (Linux; Android) SamsungBrowser/25 Chrome/120 Safari'), 'Samsung Internet');
  const win = { location: { hash: '#/position/army-1' }, innerWidth: 390, innerHeight: 844, matchMedia: () => ({ matches: true }), navigator: { userAgent: 'CriOS/130 Safari' } };
  const c = collectContext(win);
  assert.deepEqual(c, { route: '#/position/army-1', device: '휴대폰', viewport: '390x844', browser: 'Chrome' });
  assert.deepEqual(clientContext(c), { ...c, viewport: '390×844' }, 'what the page collects passes the server check');
});

const detail = {
  mode: 'detail', name: '친구', page: '비교함', context, via: 'invite',
  items: [{ topic: '화면·디자인', message: '비교표 글씨가 작아요' }, { topic: '안내문·문구', message: '원문 N이 무슨 뜻인지 몰랐어요' }],
  answers: { situation: '입대 예정', helpful: 8 },
};
test('detail mode: one issue per topic, shared answers and invite marker on each', async () => {
  const spy = upstreamSpy();
  const res = await createFeedback(spy)(post(detail), env());
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, count: 2 });
  const bodies = spy.calls.map(call => JSON.parse(call.init.body));
  assert.deepEqual(bodies.map(b => b.title), ['[상세·화면·디자인] [비교함] 비교표 글씨가 작아요', '[상세·안내문·문구] [비교함] 원문 N이 무슨 뜻인지 몰랐어요']);
  for (const [i, b] of bodies.entries()) {
    assert.match(b.body, new RegExp(`\\*\\*주제\\*\\*: .+ \\(같이 보낸 2건 중 ${i + 1}번째\\)`));
    assert.match(b.body, /- 지금 상황: 입대 예정\n- 도움이 될 것 같은 정도: 8 \/ 10/);
    assert.match(b.body, /- 들어온 길: 피드백 요청 주소\(\/feedback\)/);
  }
  const none = feedbackIssues({ ...detail, items: [detail.items[0]], answers: { situation: '???', helpful: 11 } }).issues[0].text;
  assert.match(none, /지금 상황: 답하지 않음\n- 도움이 될 것 같은 정도: 답하지 않음/);
  assert(!none.includes('같이 보낸'));
});

test('detail mode validation: topics, item count, each message length', () => {
  assert.equal(feedbackIssues({ ...detail, items: [] }), null);
  assert.equal(feedbackIssues({ ...detail, items: Array(6).fill(detail.items[0]) }), null);
  assert.equal(feedbackIssues({ ...detail, items: [{ topic: '해킹', message: '다섯 글자 이상' }] }), null);
  assert.equal(feedbackIssues({ ...detail, items: [detail.items[0], { topic: '기타', message: '짧음' }] }), null);
  assert.deepEqual(PAGE_TOPICS, TOPICS, 'page and server topic lists match');
  assert.deepEqual(PAGE_SITUATIONS, SITUATIONS, 'page and server situation lists match');
});

test('page builds payloads: simple, detail with blanks dropped, optional answers', () => {
  assert.deepEqual(buildPayload({ mode: 'simple', simple: '  다섯 글자 이상 ', name: ' 별명 ' }), { mode: 'simple', message: '다섯 글자 이상', name: '별명' });
  assert.match(buildPayload({ mode: 'simple', simple: '짧음' }).error, /5자/);
  const p = buildPayload({ mode: 'detail', items: [{ topic: '오류', message: '버튼이 안 눌려요' }, { topic: '기타', message: '   ' }], situation: '복무 중', helpful: '10' });
  assert.deepEqual(p, { mode: 'detail', items: [{ topic: '오류', message: '버튼이 안 눌려요' }], name: '', answers: { situation: '복무 중', helpful: 10 } });
  assert.deepEqual(buildPayload({ mode: 'detail', items: [{ topic: '오류', message: '버튼이 안 눌려요' }] }).answers, {});
  assert.match(buildPayload({ mode: 'detail', items: [{ topic: '오류', message: ' ' }] }).error, /한 칸 이상/);
  assert.equal(feedbackIssues({ ...p, page: '비교함' }).issues.length, 1, 'what the page builds passes the server check');
});

test('invite address: /feedback or ?feedback, nothing else', () => {
  assert.equal(isInviteUrl({ pathname: '/feedback', search: '' }), true);
  assert.equal(isInviteUrl({ pathname: '/feedback/', search: '' }), true);
  assert.equal(isInviteUrl({ pathname: '/', search: '?feedback' }), true);
  assert.equal(isInviteUrl({ pathname: '/', search: '' }), false);
  assert.equal(isInviteUrl({ pathname: '/feedbackx', search: '?x=1' }), false);
});

import { mimiIssue, MIMI_PER_IP, MIMI_REASONS } from '../relay/feedback.mjs';
import { buildMimiReport, shouldAutoReport, createMimiReporter, AUTO_LIMIT } from '../js/mimi-report.js';
import { DROP_REASONS } from '../js/agent.js';

const mimiTrace = { outcome: 'filtered', status: 200, rounds: 2, retried: true,
  calls: [{ name: 'search_specialties', args: { query: '@someone' } }], raw: '육군은 {v7}개월이에요. ```x``` ~~~', drops: [{ sentence: '육군은 {v7}개월이에요.', reason: 'placeholder' }] };

test('mimi log: page report passes the server check and becomes a readable issue', async () => {
  assert.deepEqual(Object.keys(DROP_REASONS).sort(), Object.keys(MIMI_REASONS).sort(), 'page and server reason lists match');
  const report = buildMimiReport({ question: '복무기간 @everyone 알려줘', trace: mimiTrace, context });
  assert.equal(report.calls[0], 'search_specialties', 'only tool names are sent, not their arguments');
  const issue = mimiIssue(report);
  assert.match(issue.title, /^\[미미 기록·걸러짐\] 복무기간 @​everyone 알려줘/);
  assert.match(issue.text, /- \*\*받지 않은 자리표시\(자료 없이 숫자 칸을 쓰거나 특기 ref를 값처럼 씀\)\*\*: 육군은 \\\{v7\\\}개월이에요\\\./);
  assert.match(issue.text, /다시 쓰게 함: 예 · Gemini 차례 2번 · 부른 도구: search_specialties/);
  assert.match(issue.text, /<details><summary>미미\(Gemini\)의 원래 답<\/summary>\n\n~~~text\n육군은 \{v7\}개월이에요\. ```x``` ~~\n~~~/);
  assert.match(mimiIssue({ ...report, trigger: 'user', note: '이상해요 고쳐 주세요' }).title, /^\[미미 기록·오류 보고\]/);
  assert.match(mimiIssue({ ...report, outcome: 'answer', retried: false }).title, /^\[미미 기록·일부 걸러짐\]/);
  assert.match(mimiIssue({ ...report, outcome: 'answer' }).title, /^\[미미 기록·다시 써서 답함\]/);
  for (const bad of [{ trigger: 'x' }, { question: '' }, { outcome: 'hacked' }, { drops: [{ reason: 'x', sentence: '' }] }, { calls: ['rm -rf'] }, { raw: 'a'.repeat(4001) }]) {
    assert.equal(mimiIssue({ ...report, ...bad }), null, JSON.stringify(bad).slice(0, 40));
  }
  const spy = upstreamSpy();
  let time = 5_000_000;
  const handle = createFeedback(spy, () => time);
  assert.equal((await handle(post(report), env())).status, 200);
  assert.match(JSON.parse(spy.calls[0].init.body).title, /미미 기록/);
  for (let i = 1; i < MIMI_PER_IP; i++) await handle(post(report), env());
  assert.equal((await handle(post(report), env())).status, 429, 'mimi logs have their own per-IP cap');
  assert.equal((await handle(post(good), env())).status, 200, 'and do not use up the person\'s feedback quota');
});

test('mimi log: auto reports only for filtered, partial, failed turns, a few per tab', async () => {
  assert.equal(shouldAutoReport({ outcome: 'answer', drops: [] }), false);
  assert.equal(shouldAutoReport({ outcome: 'answer', drops: [{}] }), true);
  assert.equal(shouldAutoReport({ outcome: 'filtered', drops: [] }), true);
  assert.equal(shouldAutoReport({ outcome: 'error', status: 502, drops: [] }), true);
  assert.equal(shouldAutoReport({ outcome: 'error', status: 'network', drops: [] }), false, 'offline is not reported');
  assert.equal(shouldAutoReport({ outcome: 'cancelled', drops: [] }), false);
  const sent = [];
  const request = async (url, init) => { if (!init?.method) return Response.json({ enabled: true }); sent.push(JSON.parse(init.body)); return Response.json({ ok: true }); };
  const reporter = createMimiReporter({ request, win: null });
  for (let i = 0; i < AUTO_LIMIT + 2; i++) await reporter.auto({ question: '질문', trace: mimiTrace });
  assert.equal(sent.length, AUTO_LIMIT);
  assert.equal(await reporter.auto({ question: '질문', trace: { outcome: 'answer', drops: [] } }), null);
  assert.equal((await reporter.user({ question: '질문', trace: mimiTrace })).ok, true, 'manual sends are not capped by the auto limit');
  assert.equal(sent.at(-1).trigger, 'user');
  const off = createMimiReporter({ request: async () => Response.json({ enabled: false }), win: null });
  assert.equal((await off.user({ question: '질문', trace: mimiTrace })).ok, false);
});

import { reportConfirmHtml } from '../js/mimi-report.js';
test('mimi log: the confirm step shows what will be sent, escaped, before anything goes out', () => {
  const html = reportConfirmHtml({ question: '<b>복무기간</b> 알려줘', shown: '자료에 없어요.', trace: mimiTrace });
  assert.match(html, /이 답변의 오류를 보고할까요\?/);
  assert.match(html, /&lt;b&gt;복무기간&lt;\/b&gt; 알려줘/);
  assert.match(html, /검사에서 뺀 문장 1개와 이유/);
  assert.match(html, /프로필·앞 대화·IP는 보내지 않아요/);
  assert.match(html, /data-report-send/);
  assert.match(html, /data-report-cancel/);
  assert.match(reportConfirmHtml({ question: '질문', trace: { drops: [] } }), /정해진 방식으로 넘어간 경우/);
  assert.doesNotMatch(reportConfirmHtml({ question: '질문', trace: { drops: [] } }), /뺀 문장/);
});
