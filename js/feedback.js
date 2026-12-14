// 시연(데모) 피드백: 맨 위 '시연 안내 줄'의 의견 보내기 버튼 + 푸터 버튼 → 사이트 안 창.
// - 간단 모드: 한 줄 의견. 상세 모드: 주제별로 여러 건 + 선택 질문(지금 상황, 도움 정도 1~10).
// - 서버(api/feedback.mjs)가 받는 곳(비공개 GitHub 저장소)이 설정돼 있다고 답할 때만 보인다.
// - 안내 줄은 헤더 위에 있고 따라 내려오지 않아서, 화면을 가리거나 미미(오른쪽 아래)와 겹치지 않는다.
export const FEEDBACK_URL = '/api/feedback';
export const MESSAGE_MIN = 5;
export const MESSAGE_MAX = 500;
export const NAME_MAX = 20;
export const ITEM_LIMIT = 5;
// 서버(relay/feedback.mjs)와 같은 목록이어야 한다.
export const TOPICS = ['화면·디자인', '안내문·문구', '군사특기 자료', '미미 답변', '기능 제안', '오류', '기타'];
export const SITUATIONS = ['입대 예정', '입대 고민 중', '가족·지인이 입대 예정', '복무 중', '군필(전역)', '해당 없음'];

// 지금 보고 있는 화면 이름(피드백이 어느 화면 이야기인지 알 수 있게 함께 보낸다).
export function pageName(hash = '', chatOpen = false) {
  if (chatOpen) return '미미에게 묻기';
  if (!hash || hash === '#' || hash === '#/') return '시작 화면';
  if (hash.startsWith('#/position/')) return '군사특기 상세';
  return { '#/guide': '입대 안내', '#/profile': '내 프로필', '#/search': '군사특기 찾기', '#/candidates': '후보 목록', '#/compare': '비교함' }[hash] || '기타';
}

// 어떤 상태에서 보낸 피드백인지 함께 보내는 정보. 개인정보는 넣지 않는다(입력창에 한 줄로 알린다).
export function deviceKind(width, coarse) {
  if (!coarse) return 'PC';
  return width >= 768 ? '태블릿' : '휴대폰';
}
export function browserName(ua = '') {
  if (/KAKAOTALK/i.test(ua)) return '카카오톡';
  if (/NAVER\(inapp/i.test(ua)) return '네이버';
  if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet';
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Firefox|FxiOS/.test(ua)) return 'Firefox';
  if (/Chrome|CriOS/.test(ua)) return 'Chrome';
  if (/Safari/.test(ua)) return 'Safari';
  return '기타';
}
export function collectContext(win = window) {
  const route = /^#\/[\w/.-]{0,80}$/.test(win.location.hash) ? win.location.hash : '';
  return {
    route,
    device: deviceKind(win.innerWidth, win.matchMedia?.('(pointer: coarse)').matches),
    viewport: `${win.innerWidth}x${win.innerHeight}`,
    browser: browserName(win.navigator.userAgent),
  };
}

export function errorMessage(status) {
  if (status === 429) return '지금 보내는 사람이 많아 잠시 막혔어요. 쓰신 내용은 그대로 있으니 10분쯤 뒤에 다시 보내 주세요.';
  if (status === 400 || status === 413) return `의견은 한 칸에 ${MESSAGE_MIN}자 이상 ${MESSAGE_MAX}자 이하로 적어 주세요.`;
  return '지금은 보내지 못했어요. 잠시 뒤에 다시 시도해 주세요.';
}

// 피드백 요청용 주소(/feedback, 로컬 시험은 ?feedback)로 들어왔는지. 한 번 들어오면 이 탭에서는 계속 기록한다.
export const INVITE_KEY = 'mimipa-feedback-invite';
export function isInviteUrl(loc) {
  return /^\/feedback\/?$/.test(loc.pathname) || new URLSearchParams(loc.search).has('feedback');
}

// 창의 입력값을 서버로 보낼 모양으로 만든다. 문제가 있으면 { error }.
export function buildPayload({ mode, simple = '', items = [], name = '', situation = '', helpful = '' }) {
  const len = text => [...text.trim()].length;
  if (mode !== 'detail') {
    if (len(simple) < MESSAGE_MIN) return { error: `${MESSAGE_MIN}자 이상 적어 주세요.` };
    return { mode: 'simple', message: simple.trim(), name: name.trim() };
  }
  const filled = items.filter(item => item.message.trim());
  if (!filled.length) return { error: '의견을 한 칸 이상 적어 주세요.' };
  if (filled.some(item => len(item.message) < MESSAGE_MIN)) return { error: `의견은 한 칸에 ${MESSAGE_MIN}자 이상 적어 주세요.` };
  const answers = {};
  if (SITUATIONS.includes(situation)) answers.situation = situation;
  if (/^(?:[1-9]|10)$/.test(String(helpful))) answers.helpful = Number(helpful);
  return { mode: 'detail', items: filled.map(item => ({ topic: TOPICS.includes(item.topic) ? item.topic : '기타', message: item.message.trim() })), name: name.trim(), answers };
}

const ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 4h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
const topicOptions = selected => TOPICS.map(t => `<option${t === selected ? ' selected' : ''}>${t}</option>`).join('');

const dialogMarkup = () => `
  <form class="feedback-form" novalidate>
    <div class="feedback-head">
      <h2 id="feedback-title">의견 보내기</h2>
      <button type="button" class="feedback-close" data-feedback-close aria-label="닫기">×</button>
    </div>
    <p class="feedback-lead" data-simple-only>지금 보고 계신 미미파는 시연용이에요. 써 보면서 불편했던 점, 헷갈린 말, 있었으면 하는 기능을 짧게 남겨 주세요.</p>
    <p class="feedback-lead" data-detail-only hidden>주제가 다른 의견은 칸을 나눠 적어 주세요. 칸마다 따로 정리해서 읽어요.</p>

    <div data-simple-only>
      <label class="feedback-label" for="feedback-message">의견</label>
      <textarea id="feedback-message" rows="5" maxlength="${MESSAGE_MAX}" placeholder="예: 후보 목록에서 조건 줄이 무슨 뜻인지 헷갈렸어요."></textarea>
      <div class="feedback-meta"><span></span><span class="feedback-count"><span data-feedback-count>0</span>/${MESSAGE_MAX}</span></div>
      <button type="button" class="feedback-more" data-mode="detail">
        <span><strong>더 구체적으로 도와주고 싶어요</strong><small>주제별로 나눠 쓰고, 짧은 질문 두 개에 답할 수 있어요</small></span>
        <span class="feedback-more-go" aria-hidden="true">상세 피드백 →</span>
      </button>
    </div>

    <div data-detail-only hidden>
      <button type="button" class="feedback-back" data-mode="simple">← 간단히 쓰기</button>
      <ol class="feedback-items"></ol>
      <button type="button" class="feedback-add">+ 다른 주제 의견 추가</button>
      <fieldset class="feedback-q">
        <legend>지금 어떤 상황이세요? <span class="optional">(선택)</span></legend>
        <div class="feedback-chips">${SITUATIONS.map(s => `<label><input type="radio" name="situation" value="${s}"><span>${s}</span></label>`).join('')}</div>
      </fieldset>
      <fieldset class="feedback-q">
        <legend>이 서비스가 도움이 될 것 같나요? <span class="optional">(선택, 1 전혀 아니다 ~ 10 매우 그렇다)</span></legend>
        <div class="feedback-scale">${Array.from({ length: 10 }, (_, i) => `<label><input type="radio" name="helpful" value="${i + 1}"><span>${i + 1}</span></label>`).join('')}</div>
      </fieldset>
    </div>

    <label class="feedback-label" for="feedback-name">누구인지 <span class="optional">(선택, 별명만)</span></label>
    <input id="feedback-name" type="text" maxlength="${NAME_MAX}" autocomplete="off" placeholder="예: 같은 과 친구">
    <p class="feedback-privacy">이름·전화번호·학번 같은 개인정보는 적지 마세요.</p>
    <p class="feedback-auto">함께 보내는 정보: 보던 화면, 기기 종류·화면 크기, 브라우저, 사이트 버전, 보낸 시각</p>
    <div class="feedback-trap" aria-hidden="true"><label>웹사이트<input name="website" type="text" tabindex="-1" autocomplete="off"></label></div>
    <p class="feedback-error" role="alert" hidden></p>
    <div class="feedback-actions">
      <button type="button" class="button secondary" data-feedback-close>취소</button>
      <button type="submit" class="button primary">보내기</button>
    </div>
  </form>
  <div class="feedback-done" hidden>
    <h2 tabindex="-1">고마워요!</h2>
    <p data-done-text>의견이 잘 전달됐어요. 더 좋은 미미파를 만드는 데 쓸게요.</p>
    <div class="feedback-actions"><button type="button" class="button primary" data-feedback-close>닫기</button></div>
  </div>`;

// mimi: 미미 캐릭터 SVG를 돌려주는 함수(js/mascot.js mimiSvg). mascot.js는 화면 크기를 읽어 Node 테스트에서 불러올 수 없어 주입받는다.
export function setupFeedback({ mimi = () => '', storage = globalThis.sessionStorage, footer = document.querySelector('.site-footer'), header = document.querySelector('.site-header'), isChatOpen = () => false, request = (...args) => fetch(...args) } = {}) {
  if (!footer || typeof HTMLDialogElement === 'undefined') return;
  request(FEEDBACK_URL, { headers: { Accept: 'application/json' } })
    .then(r => r.ok ? r.json() : null)
    .then(data => { if (data?.enabled === true) mount({ footer, header, isChatOpen, request, storage, mimi }); })
    .catch(() => {});
}

function mount({ footer, header, isChatOpen, request, storage, mimi }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'feedback-dialog';
  dialog.setAttribute('aria-labelledby', 'feedback-title');
  dialog.innerHTML = dialogMarkup();
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const done = dialog.querySelector('.feedback-done');
  const simple = dialog.querySelector('#feedback-message');
  const count = dialog.querySelector('[data-feedback-count]');
  const list = dialog.querySelector('.feedback-items');
  const addButton = dialog.querySelector('.feedback-add');
  const error = dialog.querySelector('.feedback-error');
  const submit = form.querySelector('[type=submit]');
  let page = '기타', context = {}, mode = 'simple', opener = null;
  const invited = () => { try { return storage?.getItem(INVITE_KEY) === '1'; } catch { return false; } };

  const showError = text => { error.textContent = text; error.hidden = !text; };
  const itemMarkup = (n, topic) => `
    <li class="feedback-item">
      <div class="feedback-item-head">
        <label for="feedback-topic-${n}">주제</label>
        <select id="feedback-topic-${n}" data-topic>${topicOptions(topic)}</select>
        <button type="button" class="feedback-remove" aria-label="이 의견 칸 지우기">지우기</button>
      </div>
      <textarea data-item rows="3" maxlength="${MESSAGE_MAX}" aria-label="의견 내용" placeholder="이 주제에 대해 느낀 점을 적어 주세요."></textarea>
    </li>`;
  let serial = 0;
  function addItem(topic, text = '') {
    list.insertAdjacentHTML('beforeend', itemMarkup(++serial, topic));
    list.lastElementChild.querySelector('textarea').value = text;
    syncItems();
    return list.lastElementChild;
  }
  function syncItems() {
    const items = list.children;
    [...items].forEach(li => { li.querySelector('.feedback-remove').hidden = items.length === 1; });
    addButton.hidden = items.length >= ITEM_LIMIT;
  }
  function setMode(next) {
    mode = next;
    dialog.classList.toggle('detail', mode === 'detail');
    dialog.querySelectorAll('[data-simple-only]').forEach(el => { el.hidden = mode === 'detail'; });
    dialog.querySelectorAll('[data-detail-only]').forEach(el => { el.hidden = mode !== 'detail'; });
    showError('');
    if (mode === 'detail') {
      // 간단 모드에 적던 글은 첫 칸으로 옮긴다.
      if (!list.children.length) addItem(TOPICS[0], simple.value);
      else if (simple.value.trim() && !list.querySelector('textarea').value.trim()) list.querySelector('textarea').value = simple.value;
      list.querySelector('textarea').focus();
    } else {
      const first = list.querySelector('textarea');
      if (first && first.value.trim() && !simple.value.trim()) simple.value = first.value;
      count.textContent = [...simple.value].length;
      simple.focus();
    }
  }
  function reset() {
    form.reset(); list.innerHTML = ''; count.textContent = '0'; setMode('simple');
  }

  simple.addEventListener('input', () => { count.textContent = [...simple.value].length; showError(''); });
  dialog.addEventListener('click', event => {
    const t = event.target;
    if (t.closest('[data-feedback-close]') || t === dialog) return dialog.close();
    const modeButton = t.closest('[data-mode]');
    if (modeButton) return setMode(modeButton.dataset.mode);
    if (t.closest('.feedback-add')) return addItem(TOPICS[Math.min(list.children.length, TOPICS.length - 1)]).querySelector('select').focus();
    const remove = t.closest('.feedback-remove');
    if (remove) { const li = remove.closest('li'); li.remove(); syncItems(); list.querySelector('textarea')?.focus(); }
  });
  dialog.addEventListener('close', () => opener?.focus());

  function open(event) {
    opener = event.currentTarget;
    page = pageName(location.hash, isChatOpen());
    context = collectContext(); // 창을 연 순간의 상태
    if (!done.hidden) reset();
    form.hidden = false; done.hidden = true; showError('');
    dialog.showModal();
    (mode === 'detail' ? list.querySelector('textarea') : simple).focus();
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const payload = buildPayload({
      mode, simple: simple.value, name: form.querySelector('#feedback-name').value,
      items: [...list.children].map(li => ({ topic: li.querySelector('select').value, message: li.querySelector('textarea').value })),
      situation: form.querySelector('[name=situation]:checked')?.value || '', helpful: form.querySelector('[name=helpful]:checked')?.value || '',
    });
    if (payload.error) { showError(payload.error); return; }
    submit.disabled = true; submit.textContent = '보내는 중…';
    try {
      const response = await request(FEEDBACK_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ ...payload, page, context, via: invited() ? 'invite' : '', website: form.elements.website.value }),
      });
      if (!response.ok) { showError(errorMessage(response.status)); return; }
      const n = payload.items?.length || 1;
      dialog.querySelector('[data-done-text]').textContent = n > 1
        ? `의견 ${n}건이 잘 전달됐어요. 주제별로 나눠서 꼼꼼히 읽을게요.`
        : '의견이 잘 전달됐어요. 더 좋은 미미파를 만드는 데 쓸게요.';
      form.hidden = true; done.hidden = false;
      done.querySelector('h2').focus();
    } catch { showError(errorMessage(0)); }
    finally { submit.disabled = false; submit.textContent = '보내기'; }
  });

  // 맨 위 시연 안내 줄: 처음 들어온 사람 눈에 바로 띄고, 스크롤하면 같이 올라가서 화면을 가리지 않는다.
  const bar = document.createElement('div');
  bar.className = 'demo-bar';
  bar.innerHTML = `<div class="demo-bar-inner"><button type="button" class="demo-badge demo-intro" aria-haspopup="dialog" aria-label="시연판 안내 다시 보기" title="미미파 소개와 의견 보내는 법 다시 보기">시연판<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 7.2v4M8 4.6v.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button><p><span class="demo-long">지금 보고 계신 미미파는 시연용이에요. 써 보고 느낀 점을 들려주세요.</span><span class="demo-short">써 보고 의견을 들려주세요</span></p><button type="button" class="demo-feedback">${ICON}의견 보내기</button></div>`;
  (header || document.body.firstElementChild).before(bar);
  bar.querySelector('.demo-feedback').addEventListener('click', open);
  // 맨 왼쪽 '시연판' 표시: 누르면 /feedback으로 처음 들어왔을 때 본 안내 팝업을 언제든 다시 연다.
  const openInvite = inviteDialog(open, mimi);
  bar.querySelector('.demo-intro').addEventListener('click', openInvite);

  // 페이지 끝까지 본 사람을 위한 푸터 버튼(미미·말풍선을 피해 왼쪽 맨 아래 줄).
  const row = document.createElement('div');
  row.className = 'footer-feedback';
  row.innerHTML = `<button type="button" class="feedback-open" aria-haspopup="dialog">${ICON}의견 보내기</button>`;
  footer.append(row);
  row.querySelector('button').addEventListener('click', open);

  if (isInviteUrl(location)) {
    try { storage?.setItem(INVITE_KEY, '1'); } catch {}
    // 주소창은 원래 주소로 돌려놓는다(새로 고침해도 팝업이 다시 뜨지 않게). 기록은 이 탭의 sessionStorage에 남는다.
    try { history.replaceState(history.state, '', `/${location.hash}`); } catch {}
    openInvite();
  }
}

// 프로젝트 소개·부탁·방법 팝업. 피드백 요청 주소로 온 사람에게 한 번 보여 주고, '시연판'을 누르면 다시 연다.
// 여는 함수를 돌려준다(창은 처음 열 때 한 번만 만든다).
function inviteDialog(openFeedback, mimi) {
  let invite = null, opener = null;
  return event => {
    opener = event?.currentTarget || null;
    if (!invite) invite = build();
    if (!invite.open) invite.showModal();
    invite.querySelector('h2').focus();
  };
  function build() {
    const invite = document.createElement('dialog');
    invite.className = 'feedback-dialog invite-dialog';
    invite.setAttribute('aria-labelledby', 'invite-title');
    invite.innerHTML = `
      <div class="invite-hero">
        <div class="invite-mimi" aria-hidden="true">${mimi()}</div>
        <div>
          <span class="demo-badge">시연판</span>
          <h2 id="invite-title" tabindex="-1">미미파 시연에 와 주셔서 고마워요</h2>
          <p>전공·자격증만 알려 주면, AI 도우미 <strong>미미</strong>가 병무청 공식 자료로 나에게 맞는 군사특기를 함께 찾아 줘요.</p>
        </div>
      </div>
      <div class="invite-body">
        <section class="invite-why" aria-labelledby="invite-why-title">
          <h3 id="invite-why-title">미미파는 왜 만들었나요</h3>
          <p>공식 정보는 병무청에 다 있지만, 여러 화면에 나뉘어 있어 직접 모아 보기가 번거로워요.</p>
          <ul class="invite-why-rows">
            <li><span class="why-problem"><span class="sr-only">미미파 없이</span>정보가 여러 화면에</span><span class="sr-only">미미파에서는</span><span class="why-fix">조건·일정·접수현황을 <strong>한 화면에</strong></span></li>
            <li><span class="why-problem"><span class="sr-only">미미파 없이</span>군·회차마다 다시 검색</span><span class="sr-only">미미파에서는</span><span class="why-fix">프로필 한 번으로 <strong>네 군을 한꺼번에</strong></span></li>
            <li><span class="why-problem"><span class="sr-only">미미파 없이</span>나란히 볼 곳이 없음</span><span class="sr-only">미미파에서는</span><span class="why-fix"><strong>비교함</strong>에 3개까지 담아 한 표로</span></li>
            <li class="ai"><span class="why-problem"><span class="sr-only">미미파 없이</span>모집구분·회차… 낯선 말</span><span class="sr-only">미미파에서는</span><span class="why-fix"><strong>AI 미미</strong>가 쉬운 말로, 원문 링크와 함께</span></li>
          </ul>
          <small>정보를 모아 보여 줄 뿐, 지원 자격 판정이나 합격 예측은 하지 않아요. 최종 확인은 병무청에서 해요.</small>
        </section>
        <section class="invite-ask">
          <h3>이렇게 써 보세요 <span>5분이면 충분해요</span></h3>
          <ol class="invite-steps">
            <li><strong>내 프로필</strong>에 전공이나 자격증을 넣어 보세요. 계획만 있어도 괜찮아요.</li>
            <li>오른쪽 아래 <strong>미미</strong>를 눌러 궁금한 걸 물어보세요. AI 답변이 얼마나 쓸모 있었는지가 특히 궁금해요.</li>
            <li><strong>후보 목록</strong>과 <strong>비교함</strong>에서 군사특기를 골라 비교해 보세요.</li>
          </ol>
        </section>
        <section class="invite-how">
          <h3>의견은 이렇게 보내 주세요</h3>
          <p>화면 맨 위 <span class="invite-chip">의견 보내기</span> 버튼을 언제든 누르면 돼요. 한 줄도 좋고, <strong>상세 피드백</strong>에서 주제별로 나눠 써 주시면 더 큰 도움이 돼요. 좋았던 점보다 <strong>불편했던 점, 헷갈렸던 말</strong>이 가장 반가워요.</p>
          <small>이름·연락처 같은 개인정보는 적지 마세요.</small>
        </section>
        <div class="feedback-actions">
          <button type="button" class="button secondary" data-invite="feedback">바로 의견 쓰기</button>
          <button type="button" class="button primary" data-invite="start">미미와 둘러보기</button>
        </div>
      </div>`;
    document.body.append(invite);
    invite.addEventListener('click', event => {
      const action = event.target.closest('[data-invite]')?.dataset.invite;
      if (!action && event.target !== invite) return;
      invite.close();
      if (action === 'feedback') openFeedback({ currentTarget: document.querySelector('.demo-feedback') });
    });
    // 닫으면 '시연판'으로 다시 열었던 경우 그 버튼으로 초점을 돌려준다(처음 자동으로 뜬 경우는 그대로).
    invite.addEventListener('close', () => { if (opener && !document.querySelector('dialog[open]')) opener.focus(); });
    return invite;
  }
}
