// 지인 피드백 중계: 사이트 안의 '의견 보내기' 창에서 받은 짧은 글을 운영자의 '비공개' GitHub 저장소에 이슈로 올린다.
// - 운영자(와 작업을 돕는 AI)가 같은 곳(이슈)에서 읽는다. 공개 저장소(project-mimipa)와는 따로라 내용이 공개되지 않는다.
// - 우리 서버에는 아무것도 저장하지 않는다(DB 없음).
// - Vercel 환경 변수: FEEDBACK_GITHUB_TOKEN(비밀) = 피드백 저장소 하나에 Issues 읽기·쓰기만 허용한 토큰.
//   FEEDBACK_GITHUB_REPO(선택) = 받을 저장소, 기본값 tk2026mainq/mimipa-feedback. 토큰이 없으면 버튼이 숨는다.
// - 피드백마다 보낸 때 상태(화면·기기·사이트 버전·시각)를 자동으로 붙인다. 개인정보(IP 등)는 넣지 않는다.
// - 남용 방지: 같은 사이트에서 온 요청만, 글 길이 제한, 숨은 칸(봇 걸러내기), IP당 10분에 3번, 전체 시간당 60번.
//   서버리스 인스턴스마다 따로 세는 '최선 노력' 제한이다.
export const MESSAGE_MIN = 5;
export const MESSAGE_MAX = 500;
export const NAME_MAX = 20;
export const PER_IP_PER_WINDOW = 6; // 같은 와이파이(학교·기숙사)에서 여럿이 보내도 막히지 않게 넉넉히
export const IP_WINDOW_MS = 10 * 60_000;
export const GLOBAL_PER_HOUR = 150; // 이슈 수 기준(상세 의견은 한 번에 최대 5개)
const MAX_BYTES = 24 * 1024; // 상세 모드 5칸 × 500자, 미미 대화 기록(원래 답 4,000자)까지
const PAGES = new Set(['시작 화면', '입대 안내', '내 프로필', '군사특기 찾기', '후보 목록', '비교함', '군사특기 상세', '미미에게 묻기', '기타']);

export const DEFAULT_REPO = 'tk2026mainq/mimipa-feedback';
// 토큰과 저장소 이름이 맞는 모양일 때만 받는다. 아니면 null(버튼을 숨김).
export function issueTarget(env = {}) {
  const token = typeof env.FEEDBACK_GITHUB_TOKEN === 'string' ? env.FEEDBACK_GITHUB_TOKEN.trim() : '';
  const repo = (typeof env.FEEDBACK_GITHUB_REPO === 'string' && env.FEEDBACK_GITHUB_REPO.trim()) || DEFAULT_REPO;
  if (!/^(?:github_pat_|ghp_)\w{20,}$/.test(token) || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  return { url: `https://api.github.com/repos/${repo}/issues`, token };
}

// 방문자 글은 마크다운으로 해석되지 않게 이스케이프하고, @멘션이 알림을 보내지 않게 끊는다.
export function plainMarkdown(text) {
  return text.replace(/[\\`*_{}\[\]<>()#+\-.!|~]/g, '\\$&').replace(/@/g, '@\u200b');
}

// 어떤 상태에서 보낸 피드백인지 자동으로 붙이는 정보. 개인정보(IP·프로필 내용 등)는 넣지 않는다.
// 화면에서 오는 값은 정해진 모양만 받는다.
const DEVICES = new Set(['PC', '휴대폰', '태블릿']);
const BROWSERS = new Set(['Chrome', 'Safari', 'Edge', 'Firefox', 'Samsung Internet', '카카오톡', '네이버', '기타']);
export function clientContext(context) {
  const c = context && typeof context === 'object' && !Array.isArray(context) ? context : {};
  return {
    route: typeof c.route === 'string' && /^#\/[\w/.-]{0,80}$/.test(c.route) ? c.route : '',
    device: DEVICES.has(c.device) ? c.device : '',
    viewport: typeof c.viewport === 'string' && /^\d{2,5}x\d{2,5}$/.test(c.viewport) ? c.viewport.replace('x', '×') : '',
    browser: BROWSERS.has(c.browser) ? c.browser : '',
  };
}

// 서버가 아는 배포 상태(Vercel 시스템 환경 변수)와 받은 시각(한국시간).
export function serverContext(env = {}, time = Date.now()) {
  const sha = /^[0-9a-f]{7,40}$/.test(env.VERCEL_GIT_COMMIT_SHA || '') ? env.VERCEL_GIT_COMMIT_SHA : '';
  const owner = env.VERCEL_GIT_REPO_OWNER, repo = env.VERCEL_GIT_REPO_SLUG;
  const where = { production: '운영', preview: '미리보기', development: '개발' }[env.VERCEL_ENV] || '';
  const tags = [/^[\w./-]{1,80}$/.test(env.VERCEL_GIT_COMMIT_REF || '') ? env.VERCEL_GIT_COMMIT_REF : '', where].filter(Boolean);
  const kst = new Date(time + 9 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');
  return {
    version: sha ? `${sha.slice(0, 7)}${tags.length ? ` (${tags.join(', ')})` : ''}` : '알 수 없음(로컬)',
    commitUrl: sha && /^[\w.-]+$/.test(owner || '') && /^[\w.-]+$/.test(repo || '') ? `https://github.com/${owner}/${repo}/commit/${sha}` : '',
    receivedAt: `${kst} (한국시간)`,
  };
}

// 화면(js/feedback.js)과 같은 목록이어야 한다.
export const TOPICS = ['화면·디자인', '안내문·문구', '군사특기 자료', '미미 답변', '기능 제안', '오류', '기타'];
export const SITUATIONS = ['입대 예정', '입대 고민 중', '가족·지인이 입대 예정', '복무 중', '군필(전역)', '해당 없음'];
export const ITEM_LIMIT = 5;

// 받은 글을 검사하고 올릴 이슈 목록으로 만든다(간단 모드 1건, 상세 모드는 주제별 칸마다 1건). 문제가 있으면 null.
export function feedbackIssues(payload, server = serverContext()) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  // 제어 문자는 빼고(줄바꿈·탭 제외) 넘긴다.
  const clean = text => text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
  const okText = text => typeof text === 'string' && [...clean(text)].length >= MESSAGE_MIN && [...clean(text)].length <= MESSAGE_MAX;
  const name = typeof payload.name === 'string' ? clean(payload.name.replace(/\s+/g, ' ')) : '';
  if ([...name].length > NAME_MAX) return null;
  const detail = payload.mode === 'detail';
  let items;
  if (detail) {
    if (!Array.isArray(payload.items) || !payload.items.length || payload.items.length > ITEM_LIMIT) return null;
    if (!payload.items.every(item => item && TOPICS.includes(item.topic) && okText(item.message))) return null;
    items = payload.items.map(item => ({ topic: item.topic, message: clean(item.message) }));
  } else {
    if (!okText(payload.message)) return null;
    items = [{ topic: '', message: clean(payload.message) }];
  }
  const answers = payload.answers && typeof payload.answers === 'object' ? payload.answers : {};
  const situation = SITUATIONS.includes(answers.situation) ? answers.situation : '';
  const helpful = Number.isInteger(answers.helpful) && answers.helpful >= 1 && answers.helpful <= 10 ? answers.helpful : null;

  const page = PAGES.has(payload.page) ? payload.page : '기타';
  const c = clientContext(payload.context);
  const device = [c.device, c.viewport, c.browser].filter(Boolean).join(' · ') || '알 수 없음';
  const state = [
    '#### 보낸 때 상태(자동)',
    `- 화면: ${page}${c.route ? ` (\`${c.route}\`)` : ''}`,
    `- 기기: ${device}`,
    `- 사이트 버전: ${server.commitUrl ? `[${server.version}](${server.commitUrl})` : server.version}`,
    `- 받은 시각: ${server.receivedAt}`,
    `- 들어온 길: ${payload.via === 'invite' ? '피드백 요청 주소(/feedback)' : '일반 주소'}`,
  ];
  const extra = detail ? ['', '#### 추가 질문(선택)',
    `- 지금 상황: ${situation || '답하지 않음'}`,
    `- 도움이 될 것 같은 정도: ${helpful ? `${helpful} / 10` : '답하지 않음'}`] : [];
  const issues = items.map(({ topic, message }, i) => {
    const oneLine = message.replace(/\s+/g, ' ');
    const short = [...oneLine].length > 40 ? `${[...oneLine].slice(0, 40).join('')}…` : oneLine;
    const title = `${detail ? `[상세·${topic}] ` : ''}[${page}] ${short}`.replace(/@/g, '@​');
    const text = [
      message.split('\n').map(line => `> ${plainMarkdown(line)}`).join('\n'), '',
      ...(detail ? [`**주제**: ${topic}${items.length > 1 ? ` (같이 보낸 ${items.length}건 중 ${i + 1}번째)` : ''}`] : []),
      `**보낸 사람**: ${plainMarkdown(name) || '(적지 않음)'}`, '',
      ...state, ...extra,
    ].join('\n');
    return { title, text };
  });
  return { page, issues };
}

// ── 미미 대화 기록 ─────────────────────────────────────────────
// 미미 답변이 검사에 걸렸거나(자동) 사용자가 '오류 보고'를 눌렀을 때 그 한 차례를 이슈로 남긴다.
// 질문·미미의 원래 답·뺀 문장과 이유·부른 도구만 받는다. 프로필·앞 대화·IP는 받지 않는다.
export const MIMI_PER_IP = 10;
export const MIMI_PER_HOUR = 40;
export const MIMI_OUTCOMES = { answer: '답함', filtered: '걸러짐', error: '오류', timeout: '시간 초과' };
// 화면(js/agent.js의 DROP_REASONS)과 같은 키여야 한다.
export const MIMI_REASONS = {
  placeholder: '받지 않은 자리표시(자료 없이 숫자 칸을 쓰거나 특기 ref를 값처럼 씀)', link: '주소·링크', template: '채우지 못한 틀',
  forbidden: '합격 예측·지원율 해석·자격 판정 표현', duty: '공식 자료에 없는 업무 설명', number: '자료에 없는 숫자',
  digit: '특수 숫자 문자', count: '글로 쓴 숫자(예: 세 개)', empty: '보여 줄 한글 문장이 없음',
};
const TOOL_LABELS = new Set(['search_specialties', 'get_specialty_details', 'find_specialties_by_qualification', 'my_profile', 'official_guide']);
const cleanText = text => text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
const fence = text => `~~~text\n${text.replace(/~{3,}/g, '~~')}\n~~~`;

export function mimiIssue(payload, server = serverContext()) {
  const p = payload;
  const str = (value, max, min = 0) => typeof value === 'string' && [...cleanText(value)].length >= min && [...cleanText(value)].length <= max;
  if (!p || p.mode !== 'mimi' || !['auto', 'user'].includes(p.trigger) || !str(p.question, 300, 1) ||
      !Object.hasOwn(MIMI_OUTCOMES, p.outcome) || !str(p.raw ?? '', 4000) || !str(p.shown ?? '', 3000)) return null;
  const drops = Array.isArray(p.drops) ? p.drops : [];
  if (drops.length > 20 || !drops.every(d => d && Object.hasOwn(MIMI_REASONS, d.reason) && str(d.sentence ?? '', 500))) return null;
  const calls = Array.isArray(p.calls) ? p.calls : [];
  if (calls.length > 12 || !calls.every(name => TOOL_LABELS.has(name))) return null;
  const status = typeof p.status === 'number' && Number.isInteger(p.status) && p.status >= 100 && p.status < 600 ? String(p.status)
    : ['timeout', 'network', 'rounds', 'too-long'].includes(p.status) ? p.status : '';
  const rounds = Number.isInteger(p.rounds) && p.rounds >= 0 && p.rounds <= 10 ? p.rounds : 0;
  const question = cleanText(p.question), raw = cleanText(p.raw ?? ''), shown = cleanText(p.shown ?? '');
  const kind = p.trigger === 'user' ? '오류 보고' : p.outcome === 'answer' ? (p.retried === true ? '다시 써서 답함' : '일부 걸러짐') : MIMI_OUTCOMES[p.outcome];
  const oneLine = question.replace(/\s+/g, ' ');
  const short = [...oneLine].length > 40 ? `${[...oneLine].slice(0, 40).join('')}…` : oneLine;
  const c = clientContext(p.context);
  const device = [c.device, c.viewport, c.browser].filter(Boolean).join(' · ') || '알 수 없음';
  const note = str(p.note ?? '', MESSAGE_MAX) ? cleanText(p.note ?? '') : '';
  const text = [
    `**질문**`, question.split('\n').map(line => `> ${plainMarkdown(line)}`).join('\n'), '',
    ...(note ? ['**보낸 사람의 말**', note.split('\n').map(line => `> ${plainMarkdown(line)}`).join('\n'), ''] : []),
    `- 결과: ${MIMI_OUTCOMES[p.outcome]}${p.outcome === 'answer' && drops.length ? ` (문장 ${drops.length}개 뺌${p.retried === true ? ', 다시 쓰게 한 뒤 답함' : ''})` : ''}${status && p.outcome !== 'answer' ? ` · 상태 ${status}` : ''}`,
    `- 보낸 방법: ${p.trigger === 'user' ? '사용자가 \'오류 보고\'를 누름' : '자동(검사에 걸리거나 실패했을 때)'}`,
    `- 다시 쓰게 함: ${p.retried === true ? '예' : '아니요'} · Gemini 차례 ${rounds}번 · 부른 도구: ${calls.length ? calls.join(', ') : '없음'}`,
    '',
    ...(drops.length ? ['#### 뺀 문장', ...drops.map(d => `- **${MIMI_REASONS[d.reason]}**: ${plainMarkdown(cleanText(d.sentence ?? '').replace(/\s+/g, ' ')) || '(없음)'}`), ''] : []),
    ...(shown ? ['#### 화면에 보인 답', fence(shown), ''] : []),
    ...(raw ? ['<details><summary>미미(Gemini)의 원래 답</summary>', '', fence(raw), '', '</details>', ''] : []),
    '#### 보낸 때 상태(자동)',
    `- 기기: ${device}`,
    `- 사이트 버전: ${server.commitUrl ? `[${server.version}](${server.commitUrl})` : server.version}`,
    `- 받은 시각: ${server.receivedAt}`,
  ].join('\n');
  return { title: `[미미 기록·${kind}] ${short}`.replace(/@/g, '@\u200b'), text };
}

async function readJson(request) {
  if (Number(request.headers.get('Content-Length')) > MAX_BYTES) throw new RangeError();
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BYTES) throw new RangeError();
  return JSON.parse(text);
}

export function createFeedback(upstream = fetch, now = Date.now) {
  const counts = new Map();
  let hourStart = 0, hourTotal = 0, mimiTotal = 0;
  return async function handle(request, env) {
    const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };
    const reply = (status, data) => new Response(data ? JSON.stringify(data) : null, { status, headers });
    const target = issueTarget(env);
    // 화면은 이 응답을 보고 '의견 보내기' 버튼을 보여 줄지 정한다(설정 전에는 숨김).
    if (request.method === 'GET') return reply(200, { enabled: Boolean(target) });
    if (request.method !== 'POST') return reply(405);
    const origin = request.headers.get('Origin');
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!origin || !allowed.includes(origin)) return reply(403);
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply(415);
    if (!target) return reply(503);

    const time = now();
    for (const [key, entry] of counts) if (time - entry.start >= IP_WINDOW_MS) counts.delete(key);
    if (time - hourStart >= 3_600_000) { hourStart = time; hourTotal = 0; mimiTotal = 0; }

    let payload;
    try { payload = await readJson(request); }
    catch (error) { return reply(error instanceof RangeError ? 413 : 400); }
    // 미미 대화 기록은 의견 보내기와 따로 센다(자동 기록이 사람의 의견 몫을 쓰지 않게).
    const mimi = payload?.mode === 'mimi';
    const key = `${mimi ? 'mimi:' : ''}${env.CLIENT_IP || 'unknown'}`;
    const entry = counts.get(key) || { start: time, count: 0 };
    if (entry.count >= (mimi ? MIMI_PER_IP : PER_IP_PER_WINDOW) || (mimi ? mimiTotal >= MIMI_PER_HOUR : hourTotal >= GLOBAL_PER_HOUR) ||
        (!counts.has(key) && counts.size >= 4096)) return reply(429);
    // 사람 눈에 보이지 않는 칸(website)이 채워져 있으면 봇으로 보고 조용히 성공한 척한다.
    if (payload && typeof payload.website === 'string' && payload.website.trim()) return reply(200, { ok: true });
    let feedback;
    if (mimi) {
      const issue = mimiIssue(payload, serverContext(env, time));
      feedback = issue && { issues: [issue] };
    } else feedback = feedbackIssues(payload, serverContext(env, time));
    if (!feedback) return reply(400);
    if (!mimi && hourTotal + feedback.issues.length > GLOBAL_PER_HOUR) return reply(429);

    entry.count += 1; counts.set(key, entry);
    if (mimi) mimiTotal += 1; else hourTotal += feedback.issues.length;
    // 상세 모드는 칸마다 이슈 하나. 순서대로 올리고, 하나라도 실패하면 502(앞의 것은 이미 올라감).
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      for (const issue of feedback.issues) {
        const result = await upstream(target.url, {
          method: 'POST', signal: controller.signal, redirect: 'error',
          headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${target.token}`, 'content-type': 'application/json',
            'user-agent': 'mimipa-feedback', 'x-github-api-version': '2022-11-28' },
          body: JSON.stringify({ title: issue.title, body: issue.text }),
        });
        if (!result.ok) {
          // 원인 확인용(Vercel 로그). GitHub 오류 메시지만 남기고 토큰·피드백 내용은 남기지 않는다.
          const detail = await result.json().then(data => data?.message, () => '').catch(() => '');
          console.error(`feedback: GitHub ${result.status} ${String(detail || '').slice(0, 160)}`);
          return reply(502);
        }
      }
      return reply(200, { ok: true, count: feedback.issues.length });
    } catch (error) { console.error(`feedback: ${error?.name || 'error'}`); return reply(502); }
    finally { clearTimeout(timer); }
  };
}
