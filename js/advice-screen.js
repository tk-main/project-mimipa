import { BRANCHES } from './logic.js';
import {
  PATTERNS, PATTERN_EXAMPLES, choosePattern, keywordPattern, findBranches, findNamedSlots, findSpecialties, specialtyLabel,
} from './advice.js';
import { adviceFallback, buildAdviceResult, isLinkAnswer } from './advice-answers.js';
import { escape, link } from './view.js';

import { buildChart, renderChart } from './advice-charts.js';
import { requestAnswer, FALLBACK_NOTE } from './llm.js';
import { RELAY_URL } from './config.js';
import { buildProfileInsight, profileLabel, branchText } from './insight.js';
import { createAgentTools } from './agent-tools.js';
import { AGENT_URL, renderAgentAnswer, runAgent } from './agent.js';
import { createMimiReporter, reportConfirmHtml } from './mimi-report.js';

const fallbackNote = `<p class="hint advice-generation-note">${FALLBACK_NOTE}</p>`;
const agentFailedNote = '<p class="hint advice-generation-note">미미가 자연스러운 답을 만들지 못해 정해진 방식으로 찾았어요. <button type="button" class="text-link report-mimi" data-report-mimi aria-expanded="false">오류 보고</button></p>';
const FOLLOW_UPS = {
  P01: ['P07', 'P05'], P02: ['P01', 'P03'], P03: ['P05', 'P07'], P04: ['P07', 'P03'], P05: ['P07', 'P03'],
  P06: ['P07', 'P05'], P07: ['P05', 'P03'], P13: ['P07', 'P05'],
};
// 답변 카드는 두 부분: ① 확인된 정보(공식 자료 그대로) ② 맞춤 조언(상담형 설명 + 다음 행동).
export function renderAdviceResult(result, generated, pending = false, attempted = false) {
  const chart = renderChart(buildChart(result, generated?.chart));
  const info = `<section class="advice-part advice-info"><h3>확인된 정보 <small>병무청 공식 자료</small></h3>${result.body}${chart}${result.extra ?? ''}${result.footer}${result.note ? `<p class="hint">${escape(result.note)}</p>` : ''}</section>`;
  const cite = text => escape(text).replace(/\s*((?:\[f\d+\])+)/g, (_, group) => { const ids = group.match(/\d+/g); return `<sup class="cite" title="근거 ${ids.join(', ')}">${ids.join(',')}</sup>`; });
  let counsel = '';
  if (pending) counsel = '<p class="hint" role="status">맞춤 조언을 정리하고 있어요…</p>';
  else if (generated) counsel = `<p>${cite(generated.answer)}</p><small class="meta">AI가 위 공식 자료만 근거로 엮은 설명이에요. 숫자·날짜는 자료와 일치하는지 확인을 거쳤어요.</small>`;
  else if (result.insight) counsel = result.insight + (attempted ? fallbackNote : '');
  else if (attempted) counsel = fallbackNote;
  const follow = (FOLLOW_UPS[result.pattern] ?? []).map(id => patternsById.get(id)).filter(Boolean);
  const next = follow.length ? `<div class="advice-next"><span>이어서 물어보기</span>${follow.map(p => `<button type="button" class="chip filter-chip" data-followup="${p.id}">${escape(p.label)}</button>`).join('')}</div>` : '';
  return info + (counsel || next ? `<section class="advice-part advice-counsel"><h3><span class="advice-avatar small" aria-hidden="true">미</span>맞춤 조언</h3>${counsel}${next}</section>` : '');
}

const QUESTION_LIMIT = 500;
const OPTION_LIMIT = 30;
const PROFILE_PATTERN = { id: 'P13', label: '내 프로필 맞춤 조언' };
const patternsById = new Map([...PATTERNS, PROFILE_PATTERN].map(pattern => [pattern.id, pattern]));
const examples = ['P01', 'P04', 'P05', 'P07'].map(id => patternsById.get(id).examples[0]);

function patternMenu() {
  return `<div class="advice-chips" aria-label="질문 유형">${PATTERNS.map(({ id, label }) =>
    `<button type="button" class="chip filter-chip" data-pattern="${id}">${escape(label)}</button>`).join('')}</div>`;
}

function renderPicker(picker) {
  const { label, searchable } = picker;
  return `<div class="advice-picker">${searchable
    ? `<label>${escape(label)}<input class="advice-search" type="search" autocomplete="off" data-picker-search placeholder="공식 이름 일부 입력"></label>`
    : `<p>${escape(label)}</p>`}
    <div class="advice-results" data-picker-results><div class="advice-chips advice-options" data-picker-options aria-label="선택지"></div><p class="hint" role="status" data-picker-count></p></div>
    ${picker.options !== picker.all ? '<button type="button" class="button text-button" data-all-options>전체 목록에서 찾기</button>' : ''}
    </div>`;
}

function showOptions(node, picker, query = '') {
  const term = query.trim().normalize('NFC').toLocaleLowerCase('ko');
  // 검색어를 바꿀 때마다 결과 칸이 줄었다 늘었다 하면 대화창 내용 전체가 위아래로 튄다(맨 아래까지 내려 둔 상태에서
  // 내용이 짧아지면 스크롤이 끌려 올라가기 때문). 이 선택지에서 한 번 보인 가장 큰 높이는 비워 둔 채 유지한다.
  const results = node.querySelector('[data-picker-results]');
  const shown = results.offsetHeight;
  if (shown > (parseFloat(results.style.minHeight) || 0)) results.style.minHeight = `${shown}px`;
  const count = node.querySelector('[data-picker-count]');
  count.textContent = '';
  const matches = [];
  for (const [index, option] of picker.options.entries()) {
    const label = picker.describe(option);
    if (!label.normalize('NFC').toLocaleLowerCase('ko').includes(term)) continue;
    if (matches.length === OPTION_LIMIT) {
      count.textContent = `처음 ${OPTION_LIMIT}개 표시 · 이름으로 범위를 좁혀 주세요.`;
      break;
    }
    matches.push(`<button type="button" class="chip filter-chip" data-option="${index}">${escape(label)}</button>`);
  }
  if (!matches.length) count.textContent = '일치하는 공식 이름이 없습니다.';
  node.querySelector('[data-picker-options]').innerHTML = matches.join('');
}

// 대화창 안에서 el이 다 보이게 최소한만 스크롤한다. 아래쪽에 붙어 있는 질문 입력창(composer)이 가리는 만큼은 빼고 계산한다.
// el이 보이는 칸보다 크면 위쪽(제목·검색 칸)이 보이게 맞춘다.
function visibleArea(box) {
  const view = box.getBoundingClientRect(), gap = 12;
  return { top: view.top + gap, bottom: view.bottom - (box.querySelector('.advice-composer')?.offsetHeight ?? 0) - gap };
}
function reveal(el, smooth = false) {
  const box = el.closest('.drawer-body');
  if (!box) return el.scrollIntoView({ block: 'nearest' });
  const { top, bottom } = visibleArea(box), rect = el.getBoundingClientRect();
  let delta = rect.bottom > bottom ? rect.bottom - bottom : 0;
  if (rect.top - delta < top) delta = rect.top - top;
  if (Math.abs(delta) < 1) return;
  const calm = !smooth || matchMedia('(prefers-reduced-motion: reduce)').matches;
  box.scrollBy({ top: delta, behavior: calm ? 'auto' : 'smooth' });
}
// 사용자가 아직 그 질문을 보고 있는지(다른 곳으로 스크롤해 가지 않았는지).
function inSight(el) {
  const box = el?.closest('.drawer-body');
  if (!box || !el.getClientRects().length) return false;
  const { top, bottom } = visibleArea(box), rect = el.getBoundingClientRect();
  return rect.bottom > top && rect.top < bottom + 12;
}

export function createAdviceScreen(context, catalog, client, reporter = createMimiReporter()) {
  const turns = [];
  let root, thread, classification, warming = null;
  // 대화창을 열면 모델과 예시 문장 임베딩을 미리 준비해 첫 질문을 빠르게 한다.
  function warm() {
    // 대화형 답변을 쓸 수 있으면 분류 모델은 실패했을 때만 내려받는다.
    if (warming || AGENT_URL || navigator.onLine === false) return;
    warming = client.scoreExamples('준비', PATTERN_EXAMPLES).catch(() => {}).then(() => {});
  }

  function update(turn, focus = false) {
    const item = thread?.children[turn.index];
    if (!item || !root.isConnected) return;
    // 답이나 선택지가 새로 뜰 때 질문을 보고 있던 사람에게는 새 내용이 보이게 부드럽게 내려 준다.
    // (예전에는 답이 입력창 아래에 숨어 직접 스크롤해야 보였다.) 다른 곳을 읽으러 올라가 있으면 건드리지 않는다.
    const follow = item.dataset.status !== turn.status && ['answer', 'pick'].includes(turn.status) && inSight(item.querySelector('.advice-question'));
    item.dataset.status = turn.status;
    const moveFocus = focus || (turn.status !== 'classifying' && item.contains(document.activeElement));
    const label = turn.pattern ? patternsById.get(turn.pattern).label : '';
    const menu = ['classifying', 'menu'].includes(turn.status);
    const content = turn.status === 'classifying'
      ? `<p role="status">${turn.message}</p><details><summary>질문 유형 직접 선택</summary>${patternMenu()}</details>`
      : turn.status === 'menu' ? `<p role="status">${turn.message}</p>${patternMenu()}`
      : turn.status === 'pick' ? renderPicker(turn.picker)
      : turn.status === 'lookup' ? `<p role="status">${turn.message}</p>`
      : turn.status === 'agent' ? `<p role="status" class="agent-progress"><span class="agent-dots" aria-hidden="true"><i></i><i></i><i></i></span>${escape(turn.message)}</p>`
      : `${turn.retry ? '<p role="status">공식 자료를 불러오지 못했습니다.</p><button type="button" class="button secondary" data-retry-advice>다시 불러오기</button>' : ''}${turn.answer}`;
    item.innerHTML = `<p class="advice-question"><span class="sr-only">질문: </span>${escape(turn.question)}</p>
      <section class="advice-answer panel" tabindex="-1" aria-label="답변${label ? ' · ' + escape(label) : ''}">
        ${!menu && label ? `<div class="advice-answer-top"><h2>질문 유형: ${escape(label)}</h2><button type="button" class="button text-button" data-change-pattern>유형 바꾸기</button></div>` : ''}
        ${turn.agentFailed && turn.status !== 'agent' ? agentFailedNote : ''}${content}
      </section>`;
    if (turn.status === 'pick') showOptions(item, turn.picker);
    if (moveFocus) {
      const target = item.querySelector('[data-picker-search], [data-option], [data-pattern]') || item.querySelector('.advice-answer');
      // 선택지가 뜨면 검색 칸만 겨우 보이고 목록은 아래 입력창 뒤에 숨던 문제: 선택지 전체가 보이게 맞춘다.
      const picker = turn.status === 'pick' && item.querySelector('.advice-picker');
      target.focus({ preventScroll: Boolean(picker) });
      if (picker) reveal(picker);
    } else if (follow) reveal(item.querySelector('.advice-picker') || item, true);
  }

  function transition(turn, status, message, focus = false) {
    if (status !== 'pick') turn.picker = undefined;
    turn.status = status;
    turn.message = message;
    update(turn, focus);
  }

  function chooseSlot(turn, { label, all, preferred = [], describe, accept, searchable = true }) {
    turn.picker = { label, all, options: preferred.length ? preferred : all, describe, accept, searchable };
    transition(turn, 'pick');
  }

  async function answer(turn, slots = {}) {
    const revision = turn.revision;
    transition(turn, 'lookup', '공식 자료에서 답을 찾고 있습니다.');
    try {
      const result = turn.pattern === 'P13' ? await buildProfileInsight(slots.profile, context) : await buildAdviceResult(turn.pattern, slots, context);
      if (turn.revision !== revision) return;
      if (!result) throw new Error('empty profile');
      result.pattern = turn.pattern;
      const { facts, allowedLinks } = result;
      const payload = { question: turn.question, pattern: turn.pattern, facts, allowedLinks };
      let generated = null, attempted = false;
      if (RELAY_URL && !turn.noGenerate && result.canGenerate && facts.length && turn.question.length <= 300) {
        attempted = true;
        turn.answer = renderAdviceResult(result, null, true);
        transition(turn, 'answer');
        generated = await requestAnswer(payload);
        if (turn.revision !== revision) return;
      }
      turn.answer = renderAdviceResult(result, generated, false, attempted);
    } catch {
      if (turn.revision !== revision) return;
      turn.answer = adviceFallback(turn.pattern, slots, context);
      turn.retry = () => answer(turn, slots);
    }
    transition(turn, 'answer');
  }

  async function findEligibility(turn, branch) {
    const revision = turn.revision;
    const { store, manifest } = context;
    transition(turn, 'lookup', '공식 전공·자격·면허 이름을 불러오고 있습니다.');
    try {
      const types = Object.keys(manifest.branches[branch]?.nameFiles ?? {});
      const names = (await Promise.all(types.map(async type => (await store.names(manifest, branch, type))
        .map(name => ({ type, name }))))).flat();
      if (turn.revision !== revision) return;
      const matches = findNamedSlots(turn.question, names);
      if (matches.length === 1) return answer(turn, { branch, selection: matches[0] });
      if (!names.length) return answer(turn, { branch });
      chooseSlot(turn, {
        label: '전공·자격·면허 이름을 선택해 주세요.',
        all: names, preferred: matches, describe: option => `${option.name} (${option.type})`,
        accept: selection => answer(turn, { branch, selection }),
      });
    } catch {
      if (turn.revision !== revision) return;
      turn.answer = adviceFallback('P01', { branch }, context) + fallbackNote;
      turn.retry = () => findEligibility(turn, branch);
      transition(turn, 'answer');
    }
  }

  function selectPattern(turn, id) {
    turn.pattern = id;
    turn.revision++;
    turn.retry = undefined;
    if (classification === turn) {
      classification = undefined;
      client.cancel();
    }
    if (id === 'P01') {
      const branches = findBranches(turn.question);
      if (branches.length === 1) return findEligibility(turn, branches[0]);
      return chooseSlot(turn, {
        label: '어느 군의 군사특기를 찾으시나요?', all: BRANCHES, preferred: branches, describe: branch => branch,
        accept: branch => findEligibility(turn, branch), searchable: false,
      });
    }
    if (isLinkAnswer(id)) return answer(turn);
    const { options, matches, selected } = findSpecialties(turn.question, catalog, id);
    const count = id === 'P04' ? 2 : 1;
    function pickTargets(targets) {
      if (targets.length === count) return answer(turn, { targets });
      const all = options.filter(option => !targets.includes(option));
      const preferred = matches.filter(option => all.includes(option));
      if (!all.length) return answer(turn, { targets });
      chooseSlot(turn, {
        label: count === 1 ? '군사특기를 선택해 주세요.'
          : targets.length ? `비교할 다른 군사특기를 선택해 주세요. 선택됨: ${specialtyLabel(targets[0])}` : '비교할 첫 번째 군사특기를 선택해 주세요.',
        all, preferred, describe: option => specialtyLabel(option, id !== 'P02'),
        accept: target => pickTargets([...targets, target]),
      });
    }
    return pickTargets(selected);
  }

  // 방금 생긴 차례로 초점을 옮기고, 선택지가 있으면 선택지 전체가(없으면 차례 윗부분부터) 보이게 맞춘다.
  function focusLast() {
    const last = thread.lastElementChild;
    (last.querySelector('[data-picker-search], [data-option]') || last.querySelector('.advice-answer'))?.focus({ preventScroll: true });
    reveal(last.querySelector('.advice-picker') || last);
  }

  function addTurn(question) {
    const turn = { index: turns.length, question, status: 'menu', revision: 0 };
    turns.push(turn);
    thread.append(document.createElement('li'));
    return turn;
  }

  async function ask(text) {
    const question = text.trim().slice(0, QUESTION_LIMIT);
    if (!question) return;
    context.onQuestion?.(question);
    if (classification) {
      transition(classification, 'menu', '질문 유형을 직접 선택해 주세요.');
      classification = undefined;
      client.cancel();
    }
    const turn = addTurn(question);
    if (AGENT_URL && navigator.onLine !== false) {
      turn.classic = () => classify(turn);
      agentAnswer(turn);
      thread.lastElementChild.scrollIntoView({ block: 'nearest' });
      return;
    }
    return classify(turn);
  }

  // 미미 대화형 답변: 도구 호출 + 자리표시. 실패하면 기존 방식(유형 분류 → 공식 자료 카드)으로 넘어간다.
  async function agentAnswer(turn) {
    const revision = ++turn.revision;
    turn.mode = 'agent';
    transition(turn, 'agent', '미미가 질문을 읽고 있어요');
    const tools = createAgentTools(context, catalog);
    const earlier = turns.filter(t => t !== turn && t.index < turn.index && t.agent);
    const history = earlier.slice(-3).map(t => ({ question: t.question, answer: t.agent.plain }));
    const focus = earlier.at(-1)?.agent.focus ?? [];
    const profile = context.profile();
    const profileText = profile.selected.length ? `관심 군: ${branchText(profile.branch)} · 담은 항목: ${profileLabel(profile)}` : '';
    const trace = {};
    const result = await runAgent({
      question: turn.question, tools, history, focus, profileText, trace,
      isCancelled: () => turn.revision !== revision || !root?.isConnected,
      onProgress: lines => {
        if (turn.revision !== revision) return;
        turn.message = lines.join(' · ');
        const status = thread?.children[turn.index]?.querySelector('.agent-progress');
        if (status) status.lastChild.textContent = turn.message;
      },
    }).catch(() => null);
    if (turn.revision !== revision) return;
    // 대화 기록 리포트: 이 차례에 무슨 일이 있었는지 남겨 두고, 검사에 걸렸거나 실패했으면 자동으로 기록한다.
    turn.trace = trace;
    turn.shown = result?.plain ?? '';
    reporter.auto({ question: turn.question, trace, shown: turn.shown })?.catch(() => {});
    if (result) {
      const mentioned = tools.mentioned(result.plain);
      turn.agent = { plain: result.plain, focus: [...tools.refs.values()].filter(p => result.plain.includes(p.특기명)).slice(0, 3) };
      turn.answer = renderAgentAnswer(result, { tools, mentioned });
      transition(turn, 'answer');
      return;
    }
    turn.agentFailed = true;
    turn.noGenerate = true;
    turn.classic();
  }

  async function classify(turn) {
    const question = turn.question;
    const quick = keywordPattern(question);
    if (quick) { selectPattern(turn, quick); thread.lastElementChild.scrollIntoView({ block: 'nearest' }); return; }
    classification = turn;
    transition(turn, 'classifying', '질문 유형을 분류할 모델을 불러오고 있습니다.');
    thread.lastElementChild.scrollIntoView({ block: 'nearest' });
    try {
      if (navigator.onLine === false) throw new Error('offline');
      await warming;
      if (classification !== turn) return;
      const scores = await client.scoreExamples(question, PATTERN_EXAMPLES, stage => {
        if (classification !== turn) return;
        // Update only the status so opening the manual menu survives worker progress messages.
        const status = thread?.children[turn.index]?.querySelector('[role="status"]');
        turn.message = stage === 'computing' ? '질문 유형을 찾고 있습니다.' : '질문 유형을 분류할 모델을 불러오고 있습니다.';
        if (status) status.textContent = turn.message;
      });
      if (classification !== turn) return;
      classification = undefined;
      const id = choosePattern(scores);
      if (id) selectPattern(turn, id);
      else transition(turn, 'menu', '질문 유형이 분명하지 않습니다. 가까운 유형을 선택해 주세요.');
    } catch {
      if (classification !== turn) return;
      classification = undefined;
      transition(turn, 'menu', 'AI 분류를 사용할 수 없습니다. 질문 유형을 직접 선택해 주세요.');
    }
  }

  function profileAdvice() {
    const turn = addTurn('내 프로필에 맞춰 조언해 줘');
    turn.classic = () => { turn.pattern = 'P13'; answer(turn, { profile: context.profile() }); };
    if (AGENT_URL && navigator.onLine !== false && context.profile().selected.length) agentAnswer(turn);
    else turn.classic();
    thread.lastElementChild.scrollIntoView({ block: 'nearest' });
  }

  // '오류 보고': 먼저 보낼 내용을 보여 주는 확인 단계를 띄우고, '보내기'를 눌러야 의견 저장소로 보낸다(프로필·앞 대화 제외).
  function openReport(turn, button) {
    const item = button.closest('.advice-thread > li');
    if (!turn?.trace || button.disabled || !item) return;
    const open = item.querySelector('[data-report-form]');
    if (open) return open.querySelector('[data-report-note]').focus();
    button.setAttribute('aria-expanded', 'true');
    item.querySelector('.advice-answer').insertAdjacentHTML('beforeend', reportConfirmHtml({ question: turn.question, shown: turn.shown, trace: turn.trace }));
    const form = item.querySelector('[data-report-form]');
    form.scrollIntoView({ block: 'nearest' });
    form.querySelector('[data-report-note]').focus();
  }
  function closeReport(item) {
    item.querySelector('[data-report-form]')?.remove();
    const button = item.querySelector('[data-report-mimi]');
    button?.setAttribute('aria-expanded', 'false');
    button?.focus();
  }
  async function sendReport(turn, form) {
    const send = form.querySelector('[data-report-send]');
    const status = form.querySelector('[data-report-status]');
    if (send.disabled) return;
    send.disabled = true;
    status.textContent = '보고하는 중…';
    const result = await reporter.user({ question: turn.question, trace: turn.trace, shown: turn.shown, note: form.querySelector('[data-report-note]').value });
    if (!form.isConnected) return;
    if (result.ok) {
      const item = form.closest('.advice-thread > li');
      const button = item.querySelector('[data-report-mimi]');
      form.remove();
      if (button) { button.textContent = '보고했어요, 고마워요!'; button.disabled = true; button.removeAttribute('aria-expanded'); }
      return;
    }
    status.textContent = result.status === 429 ? '조금 전에 여러 번 보내셨어요. 10분쯤 뒤에 다시 보고해 주세요.' : '지금은 보고하지 못했어요. 잠시 뒤에 다시 시도해 주세요.';
    send.disabled = false;
  }

  function mount(container) {
    root = container.querySelector('.advice');
    thread = root.querySelector('.advice-thread');
    // 받는 곳이 설정됐을 때만 '오류 보고' 버튼을 보인다.
    const mounted = root;
    reporter.isEnabled().then(on => mounted.classList.toggle('can-report', on));
    for (const turn of turns) {
      thread.append(document.createElement('li'));
      update(turn);
    }
    const question = root.querySelector('#advice-question');
    root.querySelector('#advice-question').addEventListener('keydown', event => {
      // Enter 전송, Shift+Enter 줄바꿈. 한글 조합 중(isComposing)에는 전송하지 않는다.
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); event.target.form.requestSubmit(); }
    });
    root.addEventListener('keydown', event => {
      const form = event.key === 'Escape' && event.target.closest('[data-report-form]');
      if (form) { event.stopPropagation(); closeReport(form.closest('.advice-thread > li')); }
    });
    // 확인 단계의 '보내기'(Enter 포함). 질문 입력 폼과는 다른 폼이다.
    root.addEventListener('submit', event => {
      const form = event.target.closest('[data-report-form]');
      if (!form) return;
      event.preventDefault();
      const item = form.closest('.advice-thread > li');
      const turn = turns[[...thread.children].indexOf(item)];
      if (turn) sendReport(turn, form);
    });
    // 입력칸 아래 안내 문구는 평소에 숨기고, ⓘ 버튼을 누르면 펼친다. Esc로 다시 접는다(창은 그대로).
    const info = root.querySelector('[data-composer-info]');
    const note = root.querySelector('#advice-privacy');
    const showNote = open => { note.hidden = !open; info.setAttribute('aria-expanded', String(open)); };
    info.addEventListener('click', () => showNote(note.hidden));
    root.querySelector('#advice-form').addEventListener('keydown', event => {
      if (event.key !== 'Escape' || note.hidden) return;
      event.stopPropagation();
      showNote(false);
      info.focus();
    });
    root.querySelector('#advice-form').addEventListener('submit', event => {
      event.preventDefault();
      showNote(false);
      const value = question.value;
      question.value = '';
      ask(value);
    });
    root.addEventListener('input', event => {
      if (!event.target.matches('[data-picker-search]')) return;
      const item = event.target.closest('.advice-thread > li');
      const turn = turns[[...thread.children].indexOf(item)];
      showOptions(item, turn.picker, event.target.value);
    });
    root.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.hasAttribute('data-example')) return ask(examples[Number(button.dataset.example)]);
      if (button.hasAttribute('data-profile-advice')) return profileAdvice();
      if (button.hasAttribute('data-tour')) return context.onTour?.();
      if (button.hasAttribute('data-followup')) {
        const next = addTurn(patternsById.get(button.dataset.followup).label);
        selectPattern(next, button.dataset.followup);
        return focusLast();
      }
      const item = button.closest('.advice-thread > li');
      const turn = item ? turns[[...thread.children].indexOf(item)] : null;
      if (button.hasAttribute('data-pattern')) {
        if (turn) return selectPattern(turn, button.dataset.pattern);
        const direct = addTurn(patternsById.get(button.dataset.pattern).label);
        selectPattern(direct, button.dataset.pattern);
        focusLast();
      } else if (button.hasAttribute('data-report-mimi')) {
        openReport(turn, button);
      } else if (button.hasAttribute('data-report-cancel')) {
        closeReport(item);
      } else if (button.hasAttribute('data-structured')) {
        turn.revision++;
        turn.noGenerate = true;
        turn.classic?.();
      } else if (button.hasAttribute('data-change-pattern')) {
        turn.revision++;
        transition(turn, 'menu', '다른 질문 유형을 선택해 주세요.', true);
      } else if (button.hasAttribute('data-option')) {
        turn.picker.accept(turn.picker.options[Number(button.dataset.option)]);
      } else if (button.hasAttribute('data-all-options')) {
        turn.picker.options = turn.picker.all;
        update(turn, true);
      } else if (button.hasAttribute('data-retry-advice')) {
        const retry = turn.retry;
        turn.retry = undefined;
        retry();
      }
    });
  }

  return {
    mount,
    warm,
    profileAdvice,
    leave() {
      // Conversation and any in-flight reply live only while this screen is open.
      if (classification) {
        classification = undefined;
        client.cancel();
      }
      for (const turn of turns) turn.revision++;
      turns.length = 0;
      root = thread = undefined;
    },
    html: () => `<section class="advice">
      <header class="page-heading compact advice-heading"><span class="eyebrow">AI 조언</span><h1>병무청 자료로 답하는 도우미</h1><p>${AGENT_URL ? '미미(AI)가 질문에 맞는 병무청 자료를 직접 찾아 답해요. 숫자·날짜는 앱이 자료에서 그대로 넣어요.' : 'AI는 질문 유형만 분류하고, 답의 내용은 병무청 공식 자료에서 가져와요.'} 지원 자격이나 합격 여부는 판정하지 않아요.</p></header>
      <div class="advice-starter advice-welcome">
        <span class="advice-avatar" aria-hidden="true">미</span>
        <div class="advice-bubble"><p><strong>안녕하세요, 미미예요!</strong> 전공·자격으로 찾을 수 있는 군사특기, 면접 여부, 신체조건, 접수 일정 등을 물어보세요. 답은 병무청 자료에서 찾아 드려요.</p>
        ${context.profile().selected.length
          ? `<button type="button" class="button primary profile-advice-button" data-profile-advice>내 프로필(${context.profile().selected.length}개)로 맞춤 조언 받기</button>`
          : '<p class="hint"><a href="#/profile">내 프로필에 전공·자격을 담으면</a> 맞춤 조언도 받을 수 있어요.</p>'}
        <h2 class="sr-only">예시 질문</h2>
        <button type="button" class="chip filter-chip tour-chip" data-tour>🧭 이 화면 안내 받기</button>
        <div class="advice-chips">${examples.map((example, index) => `<button type="button" class="chip filter-chip" data-example="${index}">${escape(example)}</button>`).join('')}</div>
        <details><summary>질문 유형 직접 고르기</summary>${patternMenu()}</details></div>
      </div>
      <ol class="advice-thread" aria-label="질문과 답변" aria-live="polite"></ol>
      <form class="advice-form advice-composer" id="advice-form" autocomplete="off">
        <label class="sr-only" for="advice-question">질문 입력</label>
        <textarea id="advice-question" aria-describedby="advice-privacy" maxlength="${QUESTION_LIMIT}" rows="1" required autocomplete="off" placeholder="예: 육군 정보보호병 면접 있어?"></textarea>
        <button class="button primary" type="submit">질문하기</button>
        <button type="button" class="composer-info" data-composer-info aria-expanded="false" aria-controls="advice-privacy" aria-label="개인정보·자료 전송 안내 보기" title="개인정보·자료 전송 안내"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5"/><path d="M10 9v4.8"/><circle class="dot" cx="10" cy="6.4" r=".9"/></svg><span aria-hidden="true">안내</span></button>
        <p class="hint composer-note" id="advice-privacy" hidden>이름·연락처 등 개인정보는 적지 마세요.${RELAY_URL ? ' 답변을 만들기 위해 질문, 앞 대화, 찾은 공식 자료(프로필에 담은 전공·자격 이름 포함)를 중계 서버를 거쳐 Google Gemini에 보내요. 미미 답이 검사에 걸리거나 오류가 나면 고치기 위해 그 질문과 미미의 답을 기록해요(프로필·앞 대화 제외).' : ''}</p>
      </form>
    </section>`,
  };
}
