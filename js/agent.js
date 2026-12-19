// 미미 대화형 답변: Gemini가 도구를 골라 부르고(앱이 실행), 답변 속 숫자·날짜는 {v3} 자리표시로 적는다.
// 앱은 자리표시에 병무청 원문 값을 넣고, 받침에 맞게 조사를 고친 뒤 화면에 보여 준다.
// 문장 검사는 꼭 필요한 것만 남겼다. 문제 있는 문장은 그 문장만 빼고, 남는 문장이 없을 때만 실패로 본다.
import { RELAY_URL } from './config.js';
import { escape, link } from './view.js';
import { compact, number, writtenCount, supportedNumbers } from './llm.js';

export const AGENT_URL = RELAY_URL ? `${RELAY_URL}?agent=1` : '';
export const MAX_ROUNDS = 4;
const HISTORY_TURNS = 3;
const MAX_BODY = 90 * 1024;

const MARK = /\u0000(v\d+)\u0001/g;
// {v3}, {{v3}}, [v3], {V3}처럼 조금씩 다르게 적어도 같은 자리표시로 본다.
const PLACEHOLDER = /\{\{\s*([vV]\d+)\s*\}\}|\{\s*([vV]\d+)\s*\}|\[\s*([vV]\d+)\s*\]/g;
// 합격 예측·지원율 해석·자격 판정으로 읽히는 표현. 이런 문장은 화면에서 뺀다.
const FORBIDDEN = /합격|붙을|떨어질|가능성이?\s*(?:높|낮|크|작)|유리|불리|치열|수월|확실히|보장|지원\s*불가|지원할\s*수\s*없|지원\s*못|자격이\s*(?:있|없|돼|안)/;
const LINKISH = /https?:|www\.|\b[a-z0-9-]+\.(?:com|kr|net|org|go|co)\b|\/\//i;
// '이 점'·'이곳'의 '이'는 숫자 2가 아니라 '이것'이라는 뜻이다.
const NOT_COUNT = /이번|지난번|다음번|(?:다시\s*)?한\s*번|(?<![가-힣])이\s*(?:점|곳)/g;
// "합격 여부는 미리 알 수 없어요" 같은 선 긋기 말은 판단이 아니므로 검사에서 뺀다.
const DISCLAIMER = /합격\s*(?:여부|가능성)[은는을를이가]?\s*(?:미리\s*)?(?:알\s*수\s*없|판단(?:하지|할\s*수|해\s*드리지)|예측(?:하지|할\s*수)|말씀드리기\s*어렵)/g;
// 특기 업무 설명은 공식 자료에 없어 쓰지 않는다. 공식 안내로 돌리는 문장만 남긴다.
const DUTY = /임무|업무|직무|담당하|수행하|맡아|일을\s*해/;
const REDIRECT = /확인|안내|공식|자료에|없어|없습|찾아/;

// ── 받침에 맞는 조사 ─────────────────────────────────────────────
const PARTICLES = [['이에요', '예요'], ['이었', '였'], ['으로', '로'], ['이라', '라'], ['이나', '나'], ['이랑', '랑'],
  ['과', '와'], ['은', '는'], ['을', '를'], ['이', '가']];
const DIGIT_FINAL = { 0: 'other', 1: 'rieul', 2: 'none', 3: 'other', 4: 'none', 5: 'none', 6: 'other', 7: 'rieul', 8: 'rieul', 9: 'none' };
export function finalSound(text) {
  const trimmed = String(text).replace(/[\s)\]」』.,·~]+$/u, '');
  const last = trimmed.at(-1);
  if (!last) return null;
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return jong === 0 ? 'none' : jong === 8 ? 'rieul' : 'other';
  }
  if (last === '%') return 'none';
  if (/\d:00$/.test(trimmed)) return 'none'; // 14:00 → 14시
  if (/\d:\d{2}$/.test(trimmed)) return 'other'; // 14:30 → 30분
  if (/\d/.test(last)) {
    const digits = trimmed.match(/\d+$/)[0];
    if (/^0+$/.test(digits)) return 'other';
    if (last !== '0') return DIGIT_FINAL[last];
    return 'other'; // 십·백·천·만은 모두 받침이 있고 ㄹ이 아니다.
  }
  return null;
}
export function fixParticle(value, particle) {
  const sound = finalSound(value);
  const pair = PARTICLES.find(p => p.includes(particle));
  if (!sound || !pair) return particle;
  if (pair[0] === '으로') return sound === 'other' ? '으로' : '로';
  return sound === 'none' ? pair[1] : pair[0];
}
const MULTI = ['이에요', '예요', '이었', '였', '으로', '이라', '라', '이나', '이랑'];
const SINGLE = ['과', '와', '은', '는', '을', '를', '이', '가', '로', '나', '랑'];
const PARTICLE_AFTER = new RegExp(`^(?:(${MULTI.join('|')})|(${SINGLE.join('|')})(?![가-힣]))`);

// ── 답변 정리 ──────────────────────────────────────────────────
function supportedSet(values, question) {
  const set = new Set();
  const addAll = text => {
    for (const token of supportedNumbers(text)) {
      set.add(token);
      const date = /^(\d{4})년(\d{1,2})월(?:(\d{1,2})일)?/.exec(token);
      if (date) { set.add(`${date[1]}년`); set.add(`${date[2]}월`); set.add(`${date[1]}년${date[2]}월`); if (date[3]) { set.add(`${date[2]}월${date[3]}일`); set.add(`${date[3]}일`); } }
      const unit = /^(\d+(?:\.\d+)?)(?:개|명|회차|세|년)$/.exec(token);
      if (unit) set.add(unit[1]);
    }
    for (const plain of String(text).match(/\d+(?:\.\d+)?/g) ?? []) set.add(plain);
  };
  for (const { value } of values.values()) addAll(value);
  if (question) addAll(question);
  return set;
}

// 문장을 화면에서 빼는 이유. 기록(리포트)과 다시 쓰기 요청에 쓴다.
export const DROP_REASONS = {
  placeholder: '받지 않은 자리표시(자료 없이 숫자 칸을 쓰거나 특기 ref를 값처럼 씀)',
  link: '주소·링크',
  template: '채우지 못한 틀',
  forbidden: '합격 예측·지원율 해석·자격 판정 표현',
  duty: '공식 자료에 없는 업무 설명',
  number: '자료에 없는 숫자',
  digit: '특수 숫자 문자',
  count: '글로 쓴 숫자(예: 세 개)',
  empty: '보여 줄 한글 문장이 없음',
};

// 문제가 없으면 '', 있으면 DROP_REASONS의 키를 돌려준다.
export function sentenceProblem(sentence, { values, digitNames, supported }) {
  const ids = [...sentence.matchAll(MARK)].map(m => m[1]);
  if (ids.some(id => !values.has(id))) return 'placeholder';
  let plain = sentence.replace(MARK, ' ').replace(/\*\*/g, '');
  if (LINKISH.test(plain)) return 'link';
  if (/\[\s*s\d+\s*\]/i.test(plain)) return 'placeholder'; // 특기 ref를 값 자리에 씀
  if (/[{}]/.test(plain)) return /\{\s*[vs]\d+/i.test(plain) ? 'placeholder' : 'template'; // 채우지 못한 틀({undefined} 등)
  if (FORBIDDEN.test(plain.replace(/합격\s*점수|합격선/g, '').replace(DISCLAIMER, ''))) return 'forbidden';
  if (DUTY.test(plain) && !REDIRECT.test(plain)) return 'duty';
  for (const name of digitNames) plain = plain.split(name).join(' ');
  if ((plain.match(number) ?? []).some(token => !supported.has(compact(token)))) return 'number';
  if (/\p{N}/u.test(plain.replace(/[0-9]/g, ''))) return 'digit'; // 전각·원문자 숫자
  const counts = plain.replace(NOT_COUNT, ' ').match(writtenCount) ?? [];
  return counts.length ? 'count' : '';
}

function renderInline(text, values, used) {
  let html = '';
  let last = 0;
  for (const match of text.matchAll(MARK)) {
    html += escape(text.slice(last, match.index));
    const entry = values.get(match[1]);
    used.add(entry.id);
    html += `<span class="fact-value" title="${escape(entry.label)}">${escape(entry.value)}</span>`;
    last = match.index + match[0].length;
  }
  html += escape(text.slice(last));
  return html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*\*/g, '');
}

// 자리표시 뒤 조사를 고치고 표식으로 바꾼다. 반환 값은 표식(\0v3\1)이 들어간 글.
// 특기 ref(s1 등)는 도구 호출용이라 답변에서는 괄호째 지운다.
// 괄호 없이 문장 속에 {s1}을 값처럼 쓰면('모집은 {s1}예요') 지워도 문장이 깨지므로 남겨 두고, 검사에서 그 문장을 뺀다.
const UNIT_AFTER = /\u0000(v\d+)\u0001(회차|시간|퍼센트|개|명|점|회|번|일|분|년|월|%|건|차)/g;
const REF = /\s*[(（]\s*(?:ref\s*[:：]?\s*)?(?:\{\{?\s*s\d+\s*\}?\}|s\d+)\s*[)）]/gi;
function markPlaceholders(raw, values) {
  let text = raw.replace(REF, '').replace(PLACEHOLDER, (_, a, b, c) => `\u0000${(a || b || c).toLowerCase()}\u0001`);
  // 값에 이미 단위가 붙어 있는데 모델이 '{v1}개'처럼 단위를 또 쓰면 '157개개'가 되므로 뒤 단위를 지운다.
  text = text.replace(UNIT_AFTER, (whole, id, unit) => {
    const value = String(values.get(id)?.value ?? '').trim();
    return value.endsWith(unit) ? `\u0000${id}\u0001` : whole;
  });
  text = text.replace(/\u0000(v\d+)\u0001([가-힣]{1,3})/g, (whole, id, after) => {
    const entry = values.get(id);
    const match = entry && PARTICLE_AFTER.exec(after);
    if (!match) return whole;
    const particle = match[1] || match[2];
    return `\u0000${id}\u0001${fixParticle(entry.value, particle)}${after.slice(particle.length)}`;
  });
  return text;
}

// onDrop(sentence, reason): 뺀 문장마다 불린다(기록·다시 쓰기 요청용). 표식은 원래 {v3} 모양으로 되돌려 넘긴다.
export function finalizeAgentAnswer(raw, { values, names = new Set(), question = '', onDrop = () => {} }) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const text = markPlaceholders(raw.replace(/\r/g, '').replace(/[\u0000\u0001]/g, '').trim(), values);
  const context = {
    values,
    digitNames: [...names].filter(n => /\d/.test(n)).sort((a, b) => b.length - a.length),
    supported: supportedSet(values, question),
  };
  const lines = [];
  let kept = 0, dropped = 0;
  for (const rawLine of text.split('\n')) {
    let line = rawLine.trim().replace(/^#{1,6}\s+/, '');
    if (!line) continue;
    const bullet = /^(?:[-*•·]|\d{1,2}[.)])\s+/.exec(line);
    if (bullet) line = line.slice(bullet[0].length);
    const sentences = line.split(/(?<=[.!?。！？])\s+/u).filter(s => s.trim());
    const ok = sentences.filter(sentence => {
      const problem = sentenceProblem(sentence, context);
      if (problem) onDrop(sentence.replace(MARK, (_, id) => `{${id}}`), problem);
      return !problem;
    });
    dropped += sentences.length - ok.length;
    if (!ok.length) continue;
    kept += ok.length;
    lines.push({ bullet: Boolean(bullet), text: ok.join(' ') });
  }
  // 한글 문장이 하나도 남지 않으면 실패로 보고 기존 방식으로 넘긴다.
  if (!kept || !lines.some(l => /[가-힣]{2}/.test(l.text.replace(MARK, '')))) return null;
  const used = new Set();
  let html = '', list = [];
  const flush = () => { if (list.length) html += `<ul>${list.join('')}</ul>`; list = []; };
  for (const line of lines) {
    const inner = renderInline(line.text, values, used);
    if (line.bullet) list.push(`<li>${inner}</li>`);
    else { flush(); html += `<p>${inner}</p>`; }
  }
  flush();
  const plain = lines.map(l => (l.bullet ? '- ' : '') + l.text.replace(MARK, (_, id) => values.get(id).value).replace(/\*\*/g, '')).join('\n');
  return { html, plain, used: [...used].map(id => values.get(id)), dropped };
}

// ── 대화 진행 ─────────────────────────────────────────────────
const PROGRESS = {
  search_specialties: a => a.query ? `‘${a.query}’ 군사특기를 찾고 있어요` : `${a.branch ?? ''} 군사특기 목록을 보고 있어요`,
  get_specialty_details: a => `${(Array.isArray(a.topics) && a.topics.length ? a.topics : ['일정', '선발조건']).join('·')} 자료를 확인하고 있어요`,
  find_specialties_by_qualification: a => `‘${a.name ?? ''}’와 연결된 군사특기를 찾고 있어요`,
  my_profile: () => '내 프로필과 연결된 군사특기를 모으고 있어요',
  official_guide: () => '공식 안내를 찾고 있어요',
};
export const progressText = call => (PROGRESS[call.name] ?? (() => '자료를 찾고 있어요'))(call.args ?? {});

// 실패하면 null. trace가 있으면 마지막 상태(HTTP 코드·시간 초과·연결 실패)를 적는다.
async function post(url, body, fetcher, ms, trace = {}) {
  const controller = new AbortController();
  let timer;
  try {
    const deadline = new Promise(resolve => { timer = setTimeout(() => { controller.abort(); trace.status = 'timeout'; resolve(null); }, ms); });
    const request = (async () => {
      const response = await fetcher(url, {
        // same-origin: 보호된 Vercel 미리보기에서도 로그인 쿠키로 같은 주소의 /api/answer를 부를 수 있게 한다(앱은 쿠키를 쓰지 않는다).
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        referrerPolicy: 'no-referrer', redirect: 'error', signal: controller.signal, body,
      });
      trace.status = response.status;
      return response.ok ? await response.json() : null;
    })();
    return await Promise.race([request, deadline]);
  } catch { if (trace.status === undefined || trace.status === 200) trace.status = 'network'; return null; }
  finally { clearTimeout(timer); }
}

// 답이 통째로 걸렸거나, 자료 없이 숫자 칸을 써서 사실 문장이 빠졌을 때 한 번만 다시 쓰게 한다.
export function retryNote(drops) {
  const reasons = [...new Set(drops.map(d => DROP_REASONS[d.reason] ?? d.reason))];
  // 어떤 문장이 왜 빠졌는지 보여 줘야 같은 답을 그대로 되풀이하지 않는다(12-13 운영 기록 #11).
  const quoted = [...new Set(drops.map(d => d.sentence).filter(Boolean))].slice(0, 3).map(s => `"${String(s).slice(0, 160)}"`).join(', ');
  const refHint = drops.some(d => /\{\s*s\d+\s*\}/i.test(d.sentence ?? ''))
    ? '{s1} 같은 특기 ref는 값이 아니라서 답변에 쓰면 안 돼요. 특기는 이름으로 쓰고, 면접처럼 있음/없음인 값은 "면접이 없어요"처럼 말로 쓰세요. ' : '';
  return `[앱 안내] 방금 답의 문장 ${drops.length}개를 화면에 보여 줄 수 없었어요(이유: ${reasons.join(', ')}). ` +
    (quoted ? `빠진 문장: ${quoted}. 같은 문장을 되풀이하지 말고 고쳐 쓰세요. ` : '') + refHint +
    '숫자·날짜·기간이 필요하면 먼저 도구로 자료를 받고, 받은 결과에 있는 {v번호}만 쓰세요. 도구에도 없는 내용이면 자료에 없다고 말하고 공식 안내를 권하세요. ' +
    '합격 가능성·지원율 해석·자격 판정과 특기 업무 설명은 쓰지 마세요. 같은 질문에 다시 답해 주세요.';
}
const needsRetry = (result, drops) => !result || drops.some(d => d.reason === 'placeholder' || d.reason === 'number');

// history: [{ question, answer }] 앞 대화(값을 채운 글). profileText: 프로필 한 줄 요약(없으면 빈 문자열).
export async function runAgent({ question, tools, history = [], focus = [], profileText = '', url = AGENT_URL,
  fetcher = fetch, onProgress = () => {}, timeout = 30000, maxRounds = MAX_ROUNDS, isCancelled = () => false, trace = {} }) {
  // trace: 무슨 일이 있었는지 적는 곳(대화 기록 리포트용). outcome = answer | filtered | error | timeout | cancelled
  Object.assign(trace, { outcome: 'error', status: undefined, rounds: 0, calls: [], drops: [], raw: '', retried: false });
  if (!url || !question?.trim() || question.length > 500) return null;
  const started = Date.now();
  const preload = tools.preload(question, focus);
  let first = `[질문]\n${question}`;
  if (Object.keys(preload).length) first += `\n\n[앱이 미리 찾은 자료]\n${JSON.stringify(preload)}`;
  if (profileText) first += `\n\n[사용자 프로필]\n${profileText}`;
  const contents = [];
  for (const turn of history.slice(-HISTORY_TURNS)) {
    contents.push({ role: 'user', parts: [{ text: turn.question.slice(0, 500) }] });
    contents.push({ role: 'model', parts: [{ text: turn.answer.slice(0, 1500) }] });
  }
  contents.push({ role: 'user', parts: [{ text: first }] });
  const calls = trace.calls;
  let retried = false;
  for (let round = 0; round < maxRounds; round++) {
    const left = timeout - (Date.now() - started);
    if (left < 1500) { trace.outcome = 'timeout'; return null; }
    const body = JSON.stringify({ mode: 'agent', contents, final: round === maxRounds - 1 });
    if (new TextEncoder().encode(body).length > MAX_BODY) { trace.status = 'too-long'; return null; }
    trace.rounds = round + 1;
    const data = await post(url, body, fetcher, Math.min(13000, left), trace);
    if (isCancelled()) { trace.outcome = 'cancelled'; return null; }
    if (!Array.isArray(data?.parts)) { trace.outcome = trace.status === 'timeout' ? 'timeout' : 'error'; return null; }
    const requested = data.parts.filter(part => part.functionCall);
    if (!requested.length) {
      const raw = data.parts.map(part => part.text ?? '').join('');
      const drops = [];
      const result = finalizeAgentAnswer(raw, { values: tools.values, names: tools.names, question, onDrop: (sentence, reason) => drops.push({ sentence, reason }) });
      // 다시 쓰게 했으면 처음 답과 다시 쓴 답을 모두 남긴다.
      Object.assign(trace, { raw: trace.raw ? `${trace.raw}\n\n--- 다시 쓴 답 ---\n${raw}` : raw, drops: [...trace.drops, ...drops] });
      if (needsRetry(result, drops) && !retried && round < maxRounds - 1 && timeout - (Date.now() - started) > 4000) {
        retried = trace.retried = true;
        contents.push({ role: 'model', parts: data.parts.filter(part => typeof part.text === 'string') });
        contents.push({ role: 'user', parts: [{ text: retryNote(drops.length ? drops : [{ reason: 'empty' }]) }] });
        onProgress(['답을 자료와 다시 맞춰 보고 있어요']);
        continue;
      }
      trace.outcome = result ? 'answer' : 'filtered';
      return result && { ...result, calls, rounds: round + 1, ms: Date.now() - started };
    }
    contents.push({ role: 'model', parts: data.parts });
    requested.forEach(part => calls.push(part.functionCall));
    onProgress(requested.map(part => progressText(part.functionCall)));
    const results = await Promise.all(requested.map(part => tools.run(part.functionCall.name, part.functionCall.args)));
    if (isCancelled()) { trace.outcome = 'cancelled'; return null; }
    contents.push({ role: 'user', parts: requested.map((part, i) => ({ functionResponse: {
      name: part.functionCall.name, response: results[i], ...(part.functionCall.id ? { id: part.functionCall.id } : {}),
    } })) });
  }
  trace.outcome = 'error';
  trace.status = 'rounds';
  return null;
}

// ── 화면 ─────────────────────────────────────────────────────
const SOURCE_NAMES = {
  'https://www.data.go.kr/data/3066488/openapi.do': '병무청 군사특기 정보',
  'https://www.data.go.kr/data/3066750/openapi.do': '병무청 지원가능 분야 정보',
  'https://www.data.go.kr/data/15031295/openapi.do': '병무청 모집병 군지원 접수현황',
};
const checked = meta => {
  const date = meta?.fetchedAt ? new Date(meta.fetchedAt) : null;
  return date && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' }).format(date) : '확인 불가';
};

export function renderAgentAnswer(result, { tools, mentioned = [] }) {
  const sources = new Map();
  for (const entry of result.used) if (entry.meta?.source) sources.set(entry.meta.source, entry.meta);
  const facts = result.used.length ? `<details class="agent-facts"><summary>답변에 넣은 공식 값 ${result.used.length}개</summary>
    <ul>${result.used.map(entry => `<li><strong>${escape(entry.label)}</strong> · ${escape(entry.value)}</li>`).join('')}</ul>
    <small class="provenance">출처: ${[...sources.values()].map(meta => `${link(meta.source, SOURCE_NAMES[meta.source] ?? '병무청 공공데이터')} · 자료 확인일 ${escape(checked(meta))}`).join(' / ')}</small></details>` : '';
  const chips = mentioned.slice(0, 4).map(p => `<a class="chip filter-chip" href="#/position/${encodeURIComponent(p.id)}">${escape(p.군)} ${escape(p.특기명)} 상세 보기</a>`).join('');
  const official = [...tools.links].slice(0, 3).map(([url, label]) => `<p class="meta official-link">${link(url, label)}</p>`).join('');
  return `<section class="advice-part advice-counsel agent-answer"><h3><span class="advice-avatar small" aria-hidden="true">미</span>미미의 답변</h3>
    <div class="agent-text">${result.html}</div>
    ${chips ? `<div class="agent-chips">${chips}</div>` : ''}${official}${facts}
    <small class="meta">파란 글씨의 숫자·날짜는 AI가 아니라 앱이 병무청 자료에서 직접 넣은 값이에요. 합격 가능성이나 지원 자격은 판단하지 않아요.</small>
    <div class="advice-next"><button type="button" class="button text-button" data-structured>자료 카드로 다시 보기</button><button type="button" class="button text-button report-mimi" data-report-mimi aria-expanded="false">오류 보고</button></div></section>`;
}
