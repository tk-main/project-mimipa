// 미미: 화면 위를 오가며 말을 걸고, 누르면 옆에 대화창을 여는 마스코트 에이전트.
// 캐릭터는 이 프로젝트용으로 새로 그린 것이다(둥근 몸통 + 작은 전투모 + 깜빡이는 눈).
import { escape } from './view.js';

// 군별로 모자·배지·소품만 조금 달라진다. 몸통과 얼굴은 같은 미미.
// 무엇을 참고했고 어떤 표식을 피하는지: docs/09_캐릭터디자인참조.md
export const HATS = {
  // 기본(관심 군 '전체'): 머리 줄 로고와 같은 남색 모자 + 금색 점. 어느 한 군의 모자가 아닌 미미파 기본 모습.
  base: `<g data-hat="base"><path class="hat-base" d="M13 26c1-10 9-16 19-16s18 6 19 16z"/><path class="hat-base" d="M30 25h26a3 3 0 0 1 0 6H30z"/><circle class="badge-gold" cx="25" cy="18" r="2.6"/></g>`,
  // 육군: 국군 디지털 무늬 전투모 + 앞쪽 이병 계급장(작대기 하나). 금색 동그라미·별 같은 휘장은 쓰지 않는다.
  army: `<g data-hat="army"><path class="hat-army" d="M13 26c1-10 9-16 19-16s18 6 19 16z"/><path class="hat-camo-a" d="M17 21h4v3h-4zM34 12.5h5v3h-5zM40 19h4v3h-4zM26 22h4v2.5h-4z"/><path class="hat-camo-b" d="M23.5 13h3.5v3h-3.5zM36 21h3v3h-3zM44.5 22.5h3v2.5h-3z"/><path class="hat-army-brim" d="M30 25h26a3 3 0 0 1 0 6H30z"/><rect class="hat-rank" x="28" y="16.8" width="8" height="2.4" rx=".6"/></g>`,
  navy: `<g data-hat="navy"><path class="hat-navy" d="M15 24c0-11 7-16 17-16s17 5 17 16z"/><rect class="hat-navy-band" x="12" y="21" width="40" height="5.5" rx="2.75"/><circle class="badge-gold" cx="32" cy="15" r="2.4"/><path class="scarf-navy" d="M22 50l10 6.5 10-6.5-3.5-1.6-6.5 3.6-6.5-3.6z"/></g>`,
  air: `<g data-hat="air"><path class="hat-air" d="M14 25l7-12h24l6 12z"/><path class="hat-air-fold" d="M21 13l6 12"/><path class="badge-wing" d="M26 19c2-2 4-2 6 0 2-2 4-2 6 0-2 1-4 1-6 0-2 1-4 1-6 0z"/></g>`,
  // 해병: 각진 윗면의 팔각모 + 디지털 무늬 + 금색 닻. 빨간 원 안의 별은 다른 나라 군모로 읽혀 쓰지 않는다(2026-12-14 검토).
  marine: `<g data-hat="marine"><path class="hat-marine" d="M15 27l1.5-14 3-3.5h25l3 3.5 1.5 14z"/><path class="hat-camo-m1" d="M18 15h4v3h-4zM38 11h5v3h-5zM41 19.5h4v3h-4zM20.5 21h3.5v3h-3.5z"/><path class="hat-camo-m2" d="M24 10h3v2.5h-3zM43 14.5h3v3h-3zM36 22h3v2.5h-3z"/><path class="hat-marine-line" d="M16.5 13h31"/><path class="hat-marine-brim" d="M14.6 25h34.8a2.6 2.6 0 0 1 0 5.2H14.6a2.6 2.6 0 0 1 0-5.2z"/><g class="badge-anchor"><circle cx="32" cy="14.4" r="1.2"/><path d="M32 15.6v6.4M29.6 17.4h4.8M28.6 19.4q.2 2.8 3.4 2.8t3.4-2.8"/></g></g>`,
};
export const BRANCH_KEY = { 전체: 'base', 육군: 'army', 해군: 'navy', 공군: 'air', 해병: 'marine' };
export const mimiSvg = () => SVG;
const SVG = `<svg viewBox="0 0 64 64" aria-hidden="true" class="mimi-svg">
  <ellipse class="mimi-shadow" cx="32" cy="60" rx="15" ry="3"/>
  <g class="mimi-body-g">
    <rect class="mimi-body" x="11" y="20" width="42" height="36" rx="16"/>
    <g class="mimi-eyes"><ellipse cx="25" cy="38" rx="3" ry="3.6"/><ellipse cx="39" cy="38" rx="3" ry="3.6"/><circle class="mimi-glint" cx="26" cy="36.6" r="1"/><circle class="mimi-glint" cx="40" cy="36.6" r="1"/></g>
    <g class="mimi-eyes-happy"><path d="M22 39q3-4 6 0"/><path d="M36 39q3-4 6 0"/></g>
    <g class="mimi-eyes-sleep"><path d="M22 38.5q3 2.5 6 0"/><path d="M36 38.5q3 2.5 6 0"/></g>
    <circle class="mimi-cheek" cx="20" cy="45" r="2.6"/><circle class="mimi-cheek" cx="44" cy="45" r="2.6"/>
    <path class="mimi-mouth" d="M28 46q4 3.5 8 0"/>
    <ellipse class="mimi-mouth-o" cx="32" cy="47" rx="2.2" ry="2.6"/>
    <g class="mimi-mouth-talk"><path d="M28.2 45.6Q32 44.8 35.8 45.6Q35.4 50.2 32 50.2Q28.6 50.2 28.2 45.6Z"/><ellipse class="mimi-tongue" cx="32" cy="48.9" rx="2" ry="1.05"/></g>
    <rect class="mimi-foot mimi-foot-l" x="19" y="53" width="9" height="5" rx="2.5"/><rect class="mimi-foot mimi-foot-r" x="36" y="53" width="9" height="5" rx="2.5"/>
    <text class="mimi-zzz" x="52" y="22">z</text>
    ${Object.values(HATS).join('')}
  </g>
</svg>`;

let SIZE = innerWidth <= 600 ? 64 : 80;
const MARGIN = 18;
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createMascot({ onOpen }) {
  const root = document.createElement('div');
  root.className = 'mimi';
  root.dataset.branch = 'base';
  root.innerHTML = `<div class="mimi-bubble" role="status" aria-live="polite" hidden><p></p><div class="mimi-actions"></div><button type="button" class="mimi-bubble-close" aria-label="말풍선 닫기">×</button></div>
    <button type="button" class="mimi-button" aria-label="미미 도우미 대화창 열기" aria-expanded="false" aria-controls="assistant-drawer">${SVG}</button>`;
  document.body.append(root);
  document.body.classList.add('has-mimi');
  const button = root.querySelector('.mimi-button');
  const bubble = root.querySelector('.mimi-bubble');
  const ring = document.createElement('div');
  ring.className = 'mimi-ring';
  ring.hidden = true;
  document.body.append(ring);

  let typeTimer, bubbleTimer, wanderTimer, reactTimer, idleTimer, busy = false, pos = null, target = null;
  let homeSpot = null, moved = false, patrolOut = false; // 사용자가 끌어다 놓은 자리, 보초 걸음으로 나가 있는지
  let perchEl = null, perchWatch = null; // 대화창이 열려 있으면 그 창 위쪽 모서리에 선다
  // 걷는 시간. 평소엔 느긋하게, 화면 안내(투어) 중에는 빠르게 움직여 기다리는 느낌을 줄인다(CSS .mimi.quick과 맞춤).
  const WALK_MS = 1050, QUICK_WALK_MS = 450;
  let walkMs = WALK_MS;
  try { homeSpot = JSON.parse(sessionStorage.getItem('mimi.spot') || 'null'); } catch { /* ignore */ }

  function land() { root.classList.add('touchdown'); setTimeout(() => root.classList.remove('touchdown'), 380); }
  function place(x, y, instant = false, free = false) {
    const prev = pos;
    const maxX = innerWidth - SIZE - MARGIN, maxY = innerHeight - SIZE - MARGIN;
    // free: 대화창 모서리에 설 때는 위쪽 여백(헤더 자리) 제한 없이 정확히 그 자리에 선다.
    pos = free ? { x, y } : { x: Math.max(MARGIN, Math.min(maxX, x)), y: Math.max(MARGIN + 64, Math.min(maxY, y)) };
    const wantInstant = instant || reduceMotion();
    // 즉시 이동(instant) 뒤 첫 걸음이 순간이동하던 버그: 트랜지션을 다시 켜는 것과 위치 변경이
    // 같은 스타일 계산에 묶이면 브라우저가 애니메이션을 건너뛴다. 클래스를 먼저 빼고 리플로를 강제한다.
    if (!wantInstant && root.classList.contains('instant')) { root.classList.remove('instant'); void root.offsetWidth; }
    else root.classList.toggle('instant', wantInstant);
    root.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    root.classList.toggle('bubble-left', pos.x > innerWidth / 2);
    root.classList.toggle('bubble-below', pos.y < 220);
    if (prev && !instant && Math.hypot(pos.x - prev.x, pos.y - prev.y) > 4) {
      root.classList.toggle('face-left', pos.x < prev.x);
      root.classList.add('walking');
      clearTimeout(place.timer);
      place.timer = setTimeout(() => { root.classList.remove('walking'); land(); }, walkMs);
    }
  }
  const homeXY = () => homeSpot ? [homeSpot.x * innerWidth, homeSpot.y * innerHeight] : [innerWidth - SIZE - MARGIN, innerHeight - SIZE - MARGIN];
  function home(instant = false) {
    patrolOut = false;
    const [x, y] = homeXY();
    place(x, y, instant);
  }

  // 글자는 한 번에 여러 자씩, 문장 길이와 상관없이 0.5초 안에 다 나오게 한다(예전엔 22ms에 한 자라 긴 문장이 1~2초 걸림).
  const TYPE_TICK_MS = 15, TYPE_MAX_TICKS = 30;
  let talkTimer;
  function talk(msLong) {
    // 말하는 동안 입을 여닫는다(모양 두 개를 번갈아 보이기만 하고 늘이지 않는다). 새 말이 시작되면 처음부터 다시.
    clearTimeout(talkTimer);
    root.classList.remove('talking'); void root.offsetWidth; root.classList.add('talking');
    talkTimer = setTimeout(() => root.classList.remove('talking'), Math.max(600, Math.min(1500, msLong)));
  }
  // 휴대폰처럼 좁은 화면에서는 말풍선이 본문 아래쪽(검색 칸·버튼 등)을 오래 가린다.
  // 화면 도착 인사처럼 사용자가 부르지 않은 말풍선은 스크롤하거나 다른 곳을 누르거나 입력을 시작하면 접는다.
  const narrow = () => matchMedia('(max-width: 600px)').matches;
  let unwatch = null;
  function dismissOnInteract() {
    const startY = scrollY;
    const away = event => { if (!root.contains(event.target)) hush(); };
    const onScroll = () => { if (Math.abs(scrollY - startY) > 80) hush(); };
    addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('focusin', away, true);
    unwatch = () => {
      removeEventListener('scroll', onScroll);
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('focusin', away, true);
      unwatch = null;
    };
  }
  function say(text, { actions = [], ms = 6000, typing = true, unprompted = false } = {}) {
    clearTimeout(bubbleTimer);
    unwatch?.();
    const p = bubble.querySelector('p');
    clearInterval(typeTimer);
    let typeMs = 0;
    if (!typing || reduceMotion() || text.length > 80) { p.textContent = text; p.removeAttribute('aria-label'); }
    else {
      // 한 글자씩 나타나는 효과. 화면 낭독기는 완성된 문장을 읽도록 aria-label에 전체를 둔다.
      p.textContent = ''; p.setAttribute('aria-label', text);
      const chars = [...text], step = Math.max(1, Math.ceil(chars.length / TYPE_MAX_TICKS));
      typeMs = Math.ceil(chars.length / step) * TYPE_TICK_MS;
      let i = 0;
      typeTimer = setInterval(() => {
        i = Math.min(chars.length, i + step);
        p.textContent = chars.slice(0, i).join('');
        if (i >= chars.length) { clearInterval(typeTimer); p.removeAttribute('aria-label'); }
      }, TYPE_TICK_MS);
    }
    bubble.querySelector('.mimi-actions').innerHTML = actions.map((a, i) =>
      `<button type="button" class="button ${i ? 'secondary' : 'primary'} mimi-action" data-i="${i}">${escape(a.label)}</button>`).join('');
    bubble._actions = actions;
    bubble.hidden = false;
    talk(typeMs + 450);
    if (!actions.length && ms) bubbleTimer = setTimeout(hush, ms);
    if (unprompted && narrow()) dismissOnInteract();
  }
  function hush() { unwatch?.(); bubble.hidden = true; bubble._actions = []; clearInterval(typeTimer); }
  // 표정: happy(웃는 눈) · surprised(동그란 입) · sleepy(감은 눈 + z)
  let moodTimer;
  function mood(name, ms = 1600) {
    root.dataset.mood = name;
    clearTimeout(moodTimer);
    if (ms) moodTimer = setTimeout(() => { delete root.dataset.mood; }, ms);
  }
  // 불규칙한 깜빡임
  (function blink() {
    setTimeout(() => {
      if (!root.dataset.mood) { root.classList.add('blink'); setTimeout(() => root.classList.remove('blink'), 140); }
      blink();
    }, 2200 + Math.random() * 3800);
  })();

  bubble.addEventListener('click', event => {
    const action = event.target.closest('.mimi-action');
    // 안내 중 ×를 누르면 안내 전체를 끝낸다(말풍선만 닫히고 강조 테두리·안내 상태가 남던 버그).
    if (event.target.closest('.mimi-bubble-close')) { cancelTour(); return hush(); }
    if (action) { const a = bubble._actions[Number(action.dataset.i)]; hush(); a?.run(); return; }
    onOpen();
  });
  // 끌어서 옮기기: 6px 넘게 움직이면 드래그, 아니면 클릭으로 대화창을 연다.
  let drag = null, dragged = false;
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    drag = { sx: event.clientX, sy: event.clientY, ox: pos.x, oy: pos.y };
    dragged = false;
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener('pointermove', event => {
    if (!drag) return;
    const dx = event.clientX - drag.sx, dy = event.clientY - drag.sy;
    if (perchEl || (!dragged && Math.hypot(dx, dy) < 6)) return; // 대화창 모서리에 서 있을 때는 옮기지 않는다
    if (!dragged) { dragged = true; cancelTour(); hush(); clearHighlight(); stopWander(); root.classList.add('held'); mood('surprised', 0); }
    place(drag.ox + dx, drag.oy + dy, true);
  });
  button.addEventListener('pointerup', () => {
    if (!drag) return;
    drag = null;
    if (!dragged) return;
    root.classList.remove('held'); mood('happy', 1200); land();
    homeSpot = { x: pos.x / innerWidth, y: pos.y / innerHeight };
    try { sessionStorage.setItem('mimi.spot', JSON.stringify(homeSpot)); } catch { /* ignore */ }
    say(['여기 있을게요!', '이 자리 좋네요.', '휴, 이사 완료!'][Math.floor(Math.random() * 3)], { ms: 2000 });
  });
  button.addEventListener('click', event => {
    if (dragged) { event.preventDefault(); dragged = false; return; }
    cancelTour(); hush(); clearHighlight(); mood('happy', 900); onOpen();
  });
  // 키보드로도 옮길 수 있게: Alt+방향키
  button.addEventListener('keydown', event => {
    if (perchEl || !event.altKey || !event.key.startsWith('Arrow')) return;
    event.preventDefault();
    const step = 40, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    place(pos.x + d[0], pos.y + d[1]);
    homeSpot = { x: pos.x / innerWidth, y: pos.y / innerHeight };
    try { sessionStorage.setItem('mimi.spot', JSON.stringify(homeSpot)); } catch { /* ignore */ }
  });

  // 눈이 마우스를 따라본다(최대 2px).
  const eyes = root.querySelector('.mimi-eyes');
  addEventListener('pointermove', event => {
    if (reduceMotion() || !pos) return;
    const cx = pos.x + SIZE / 2, cy = pos.y + SIZE / 2;
    const dx = event.clientX - cx, dy = event.clientY - cy, len = Math.hypot(dx, dy) || 1;
    eyes.style.transform = `translate(${(dx / len) * 2}px, ${(dy / len) * 2}px)`;
    poke();
  }, { passive: true });

  // 스크롤하면 그 방향으로 몸을 기울이고, 멈추면 바로 선다.
  let scrollTimer, lastY = scrollY;
  addEventListener('scroll', () => {
    if (reduceMotion()) return;
    root.classList.toggle('lean-down', scrollY > lastY);
    root.classList.toggle('lean-up', scrollY < lastY);
    lastY = scrollY;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => root.classList.remove('lean-down', 'lean-up'), 220);
    poke();
  }, { passive: true });

  // 한동안 아무 입력이 없으면 기지개를 켜거나 한마디 한다.
  let idleLine = () => '';
  let sleepTimer;
  function poke() {
    if (root.dataset.mood === 'sleepy') { mood('surprised', 700); }
    clearTimeout(idleTimer); clearTimeout(sleepTimer);
    sleepTimer = setTimeout(() => { if (!busy && bubble.hidden && !document.body.classList.contains('drawer-open')) mood('sleepy', 0); }, 75000);
    idleTimer = setTimeout(() => {
      if (busy || !bubble.hidden || document.body.classList.contains('drawer-open') || document.body.classList.contains('on-landing')) return;
      root.classList.add('stretch');
      setTimeout(() => root.classList.remove('stretch'), 1200);
      const line = idleLine();
      if (line) say(line, { ms: 5000 });
    }, 30000);
  }

  // 사용자 행동에 반응: 자리를 옮기지 않고, 자기 구역에서 대상 쪽을 바라보며 폴짝 뛰고 한마디 한다.
  // 예전엔 대상 옆까지 걸어갔는데, 화면 여기저기를 오가서 필요할 때 찾기 어렵고 작업에 방해된다는 의견이 있었다.
  function react(el, text, { ms = 3800 } = {}) {
    if (busy || document.body.classList.contains('drawer-open') || document.body.classList.contains('on-landing')) return;
    clearTimeout(reactTimer);
    const r = el?.getBoundingClientRect();
    if (r?.width && pos) root.classList.toggle('face-left', r.left + r.width / 2 < pos.x + SIZE / 2);
    mood('happy', 1800);
    hush();
    root.classList.add('cheer');
    setTimeout(() => root.classList.remove('cheer'), 700);
    say(text, { ms });
  }

  function clearHighlight() { ring.hidden = true; target = null; targetSelector = ''; pinned = false; }
  function trackRing() {
    if (!target || ring.hidden) return;
    // 화면이 다시 그려져 대상이 문서에서 빠졌으면 (0,0) 크기로 쪼그라든 테두리를 그리지 않는다.
    if (!target.isConnected) return;
    const r = target.getBoundingClientRect();
    Object.assign(ring.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
  }
  addEventListener('scroll', trackRing, { passive: true });
  // 창 크기가 바뀌면 순간이동하지 않고, 화면 밖으로 나간 경우에만 안쪽으로 부드럽게 들인다.
  // 모바일 주소창이 접히며 생기는 작은 높이 변화는 무시한다.
  let lastW = innerWidth, lastH = innerHeight, resizeTimer;
  addEventListener('resize', () => {
    trackRing();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const widthChanged = Math.abs(innerWidth - lastW) > 2, bigHeight = Math.abs(innerHeight - lastH) > 140;
      lastW = innerWidth; lastH = innerHeight;
      SIZE = innerWidth <= 600 ? 64 : 80;
      if (perchEl) return perch(true);
      if (!pos || busy) return;
      if (target) return follow();
      if (widthChanged || bigHeight) { if (homeSpot || !moved) home(); else place(pos.x, pos.y); }
    }, 180);
  });

  // 대상이 화면 가운데에 오도록 직접 스크롤하고, 실제 목적지에 도착할 때까지 기다린다.
  // (예전에는 '위치가 두 프레임 그대로'를 기준으로 했는데, 부드러운 스크롤이 시작되기 전에
  //  통과해 버려서 미미가 옛 위치로 걸어간 뒤 순간이동하는 원인이 됐다.)
  function scrollToTarget(el) {
    const r = el.getBoundingClientRect();
    const max = document.documentElement.scrollHeight - innerHeight;
    const top = Math.max(0, Math.min(max, Math.round(scrollY + r.top - (innerHeight - r.height) / 2)));
    if (Math.abs(top - scrollY) < 2) return Promise.resolve();
    window.scrollTo({ top, behavior: reduceMotion() ? 'auto' : 'smooth' });
    const limit = busy ? 700 : 1400; // 안내 중에는 스크롤을 오래 기다리지 않는다.
    return new Promise(resolve => {
      const start = performance.now();
      let done = false;
      const finish = () => {
        if (done) return; done = true;
        // 시간 안에 도착하지 못했으면(탭이 가려져 애니메이션이 멈춘 경우 등) 즉시 맞춘다.
        if (Math.abs(scrollY - top) >= 2) window.scrollTo({ top, behavior: 'auto' });
        resolve();
      };
      (function check() {
        if (done) return;
        if (Math.abs(scrollY - top) < 2 || performance.now() - start > limit) finish(); else requestAnimationFrame(check);
      })();
      setTimeout(finish, limit + 100);
    });
  }
  const arrived = () => new Promise(r => setTimeout(r, reduceMotion() || !root.classList.contains('walking') ? 0 : walkMs));
  // 대상 옆자리: 오른쪽 → 왼쪽 → 아래 → 위 순서로, 대상과 겹치지 않는 자리를 고른다.
  function spotFor(r) {
    const midY = r.top + r.height / 2 - SIZE / 2;
    if (r.right + 12 + SIZE + MARGIN <= innerWidth) return [r.right + 12, midY, 'side'];
    if (r.left - 12 - SIZE >= MARGIN) return [r.left - 12 - SIZE, midY, 'side'];
    const x = Math.min(innerWidth - SIZE - MARGIN, Math.max(MARGIN, r.right - SIZE - 8));
    if (r.bottom + 8 + SIZE + MARGIN <= innerHeight) return [x, r.bottom + 8, 'below'];
    return [x, r.top - SIZE - 8, 'above'];
  }
  function besideTarget(instant = false) {
    const [x, y, side] = spotFor(target.getBoundingClientRect());
    // 도착 후 미세 보정은 짧은 거리만 즉시, 멀면 걸어서 간다.
    const snap = instant && pos && Math.hypot(x - pos.x, y - pos.y) < 16;
    place(x, y, instant ? snap : false);
    bubbleSide(side);
  }
  // 좁은 화면에서 미미가 대상 아래에 서면 말풍선도 아래로 내려 강조한 대상을 가리지 않게 한다.
  function bubbleSide(side) {
    if (side === 'below' && pos.y + SIZE + 150 <= innerHeight) root.classList.add('bubble-below');
    else if (side === 'above') root.classList.remove('bubble-below');
  }
  // 안내 중 사용자가 스크롤하면 미미도 대상 옆에 붙어 따라간다(애니메이션 없이 즉시).
  let pinned = false; // 대상 옆에 도착한 뒤에만 스크롤을 따라간다(걷는 중 따라가면 순간이동처럼 보임)
  function follow() {
    if (!pinned || !target?.isConnected || ring.hidden) return;
    const [x, y, side] = spotFor(target.getBoundingClientRect());
    place(x, y, true);
    bubbleSide(side);
  }
  addEventListener('scroll', () => { if (busy) follow(); }, { passive: true });

  // 대상 요소 옆으로 걸어가 테두리로 강조하고 설명한다.
  // 대상이 다시 그려지면(main.innerHTML 교체 등) 같은 선택자로 새 요소를 찾아 이어 붙인다.
  // 안내 중에 이동·취소되면 늦게 끝난 걸음이 테두리나 말풍선을 되살리지 않도록 순번(pointSeq)으로 막는다.
  let pointSeq = 0, targetSelector = '';
  async function point(el, text, { actions = [], ms = 0, selector = '' } = {}) {
    if (!el) return false;
    const seq = ++pointSeq;
    hush();
    pinned = false;
    // 안내 중에는 "다음"을 누르자마자 다음 설명을 띄운다. 미미는 말풍선을 단 채 대상 옆으로 걸어간다.
    if (busy) say(text, { actions, ms, typing: false });
    await scrollToTarget(el);
    if (seq !== pointSeq) return false;
    target = el; targetSelector = selector; ring.hidden = false; trackRing();
    besideTarget();
    await arrived();
    if (seq !== pointSeq || !target) return false;
    besideTarget(true);
    await arrived();
    if (seq !== pointSeq || !target) return false;
    pinned = true;
    if (!busy) say(text, { actions, ms });
    return true;
  }
  function retarget() {
    if (!target || ring.hidden) return;
    if (!target.isConnected) {
      const fresh = targetSelector && document.querySelector(targetSelector);
      if (!fresh) { cancelTour(); return; }
      target = fresh;
    }
    trackRing();
    if (pinned) follow();
  }
  let retargetFrame = 0;
  const watched = document.querySelector('main');
  if (watched && 'MutationObserver' in window) {
    new MutationObserver(() => {
      if (!target || retargetFrame) return;
      retargetFrame = requestAnimationFrame(() => { retargetFrame = 0; retarget(); });
    }).observe(watched, { childList: true, subtree: true });
  }

  // 가이드 투어: 단계마다 하이라이트하고 '다음'으로 넘어간다.
  // 각 단계는 '다음'/'그만 보기' 버튼만 기다리므로, 다른 경로(× 버튼, 미미 누르기, 대화창 열기,
  // 화면 이동, Esc)로 말풍선이 사라지면 stepDone(false)로 끝내 준다. 그러지 않으면 안내 상태(busy)와
  // 강조 테두리가 남아 미미가 더는 반응하지 않고 빈 테두리가 다른 화면 위에 떠 있게 된다.
  let tourSeq = 0, stepDone = null;
  function endStep(result) { const done = stepDone; stepDone = null; done?.(result); }
  function cancelTour() {
    if (!busy && !stepDone) return;
    pointSeq++;
    endStep(false);
    clearHighlight();
  }
  async function tour(steps) {
    cancelTour();
    const seq = ++tourSeq;
    stopWander(); busy = true;
    walkMs = QUICK_WALK_MS; root.classList.add('quick');
    // 좁은 화면에서 숨겨진 요소(예: 빈 비교함 미리보기)는 크기가 0이라 테두리가 화면 구석에 붙는다. 보이는 것만 안내한다.
    const shown = selector => { const el = document.querySelector(selector); return el?.getClientRects().length ? el : null; };
    const live = steps.filter(s => shown(s.selector));
    for (const [i, step] of live.entries()) {
      const el = shown(step.selector);
      if (!el) continue; // 그사이 화면이 바뀌어 대상이 사라진 단계는 건너뛴다.
      const next = await new Promise(resolve => {
        stepDone = resolve;
        point(el, step.text, {
          selector: step.selector,
          actions: [{ label: i === live.length - 1 ? '알겠어요' : '다음', run: () => endStep(true) }, { label: '그만 보기', run: () => endStep(false) }],
        }).then(shown => { if (!shown && stepDone === resolve) endStep(false); });
      });
      if (!next || seq !== tourSeq) break;
    }
    if (seq !== tourSeq) return; // 더 새로운 안내가 시작됐으면 정리는 그쪽에 맡긴다.
    clearHighlight(); hush(); busy = false; moved = false; home();
    // 제자리로 돌아가는 걸음까지 빠르게 마친 뒤 평소 속도로 되돌린다.
    setTimeout(() => { if (!busy) { walkMs = WALK_MS; root.classList.remove('quick'); } }, QUICK_WALK_MS + 50);
    startWander();
  }
  addEventListener('hashchange', cancelTour);
  addEventListener('keydown', event => { if (event.key === 'Escape' && busy) { cancelTour(); hush(); } });

  // 한가할 때는 자기 구역(기본은 오른쪽 아래, 옮겨 두면 그 자리)에서 보초 서듯 짧게 왔다 갔다만 한다.
  // 화면을 가로지르지 않으므로 늘 같은 곳에서 찾을 수 있다. 좁은 화면에서는 본문을 가리지 않게 서 있기만 한다.
  const PATROL_PX = 56, PATROL_MS = 14000;
  function startWander() {
    stopWander();
    if (reduceMotion()) return;
    wanderTimer = setInterval(() => {
      if (busy || moved || document.hidden || !bubble.hidden || document.body.classList.contains('drawer-open')) return;
      if (innerWidth <= 600) { if (patrolOut) { patrolOut = false; home(); } return; }
      patrolOut = !patrolOut;
      if (!patrolOut) return home();
      const [hx, hy] = homeXY();
      // 화면 가운데 쪽으로 한 걸음 나갔다가 다음 차례에 돌아온다.
      place(hx + (hx + SIZE / 2 > innerWidth / 2 ? -PATROL_PX : PATROL_PX), hy);
    }, PATROL_MS);
  }
  function stopWander() { clearInterval(wanderTimer); }

  // 대화창 위쪽 모서리(왼쪽 위)에 발을 딛고 선다. 발바닥은 그림(64칸) 아래에서 5.5칸 위(y≈58.5).
  // 창이 열릴 때 커지는 애니메이션(transform) 중에도 최종 자리를 쓰도록 offsetLeft/Top(배치 값)을 쓴다.
  // dy: 휴대폰 시트를 손으로 끌어내리는 중이면 그만큼 같이 내려간다.
  function perch(instant = false, dy = 0) {
    if (!perchEl || perchEl.hidden) return;
    const inset = SIZE <= 64 ? 14 : 18;
    place(perchEl.offsetLeft + inset, perchEl.offsetTop - Math.round(SIZE * 58.5 / 64) + dy, instant, true);
    root.classList.remove('face-left');
  }
  function quickWalk() {
    walkMs = QUICK_WALK_MS; root.classList.add('quick');
    clearTimeout(quickWalk.timer);
    quickWalk.timer = setTimeout(() => { if (!busy) { walkMs = WALK_MS; root.classList.remove('quick'); } }, QUICK_WALK_MS + 50);
  }
  function setOpen(open, panel) {
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', open ? '미미 도우미 대화창 닫기' : '미미 도우미 대화창 열기');
    perchWatch?.disconnect(); perchWatch = null;
    if (open) {
      cancelTour(); clearHighlight(); hush();
      perchEl = panel ?? null;
      root.classList.add('perched');
      quickWalk(); perch();
      // 휴대폰 키보드가 올라오거나 창 크기가 바뀌면 창 높이가 바뀌므로 따라 선다.
      // '크게 보기'로 창이 커지고 작아질 때도 새 모서리로 (걸어서) 옮겨 간다.
      if (perchEl && 'ResizeObserver' in window) { perchWatch = new ResizeObserver(() => perch()); perchWatch.observe(perchEl); }
    } else {
      perchEl = null;
      root.classList.remove('perched');
      quickWalk();
    }
  }
  // 대화창에 답이 올라오면 입을 뻥긋하며 기뻐한다.
  function chatter() { mood('happy', 1400); talk(1200); }

  home(true);
  startWander();
  poke();
  const LINES = { base: '전체 모드예요! 육·해·공·해병 군사특기를 모두 같이 볼게요.', army: '육군 모드예요! 전투모 착용 완료.', navy: '해군 모드예요! 세일러모를 썼어요.', air: '공군 모드예요! 날개 배지 반짝.', marine: '해병 모드예요! 팔각모 착용!' };
  function setBranch(branch, announce = false) {
    const key = BRANCH_KEY[branch] ?? 'base';
    document.body.dataset.branch = key;
    if (root.dataset.branch === key) return;
    root.dataset.branch = key;
    if (announce) { root.classList.add('changing'); setTimeout(() => root.classList.remove('changing'), 600); }
  }
  return {
    setBranch, say, hush, point, tour, home, clearHighlight, react, mood,
    setIdleLine(fn) { idleLine = fn; },
    branchLine: branch => LINES[BRANCH_KEY[branch] ?? 'base'],
    setOpen, chatter, perch,
    cancelTour,
    get busy() { return busy; },
  };
}
