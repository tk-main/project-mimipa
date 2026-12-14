// 휴대폰 화면 보정: 키보드가 올라온 동안의 '실제로 보이는 칸'과, 창 뒤 화면이 따라 스크롤되는 것 막기.
//
// iPhone Safari는 키보드가 올라와도 화면 고정(position: fixed) 요소의 기준 칸을 줄이지 않고, 입력칸이 보이게
// 화면을 밀어 올린다. 그래서 가운데 뜬 창(의견 보내기)이 위아래로 잘리고, 창 아래로 뒤 화면이 비쳤다.
// visualViewport(지금 실제로 보이는 칸)의 위치·높이를 CSS 변수(--vv-top, --vv-height)로 넘기고,
// 키보드가 올라와 있으면 <html class="keyboard-open">을 단다. 창은 이 값으로 보이는 칸 안에 맞춘다(css/style.css).

// 보이는 칸이 이만큼 이상 줄면 키보드로 본다(주소창이 접히고 펴지는 정도의 차이는 넘지 않는다).
const KEYBOARD_MIN = 120;

export function isKeyboardOpen({ layoutHeight, viewHeight, scale = 1 }) {
  // 두 손가락으로 확대한 것(scale > 1)도 보이는 칸이 줄지만 키보드가 아니다.
  return scale < 1.05 && layoutHeight - viewHeight > KEYBOARD_MIN;
}

export function trackViewport(win = window) {
  const vv = win.visualViewport;
  if (!vv) return;
  const root = win.document.documentElement;
  let frame = 0;
  const apply = () => {
    frame = 0;
    root.style.setProperty('--vv-top', `${Math.max(0, Math.round(vv.offsetTop))}px`);
    root.style.setProperty('--vv-height', `${Math.round(vv.height)}px`);
    root.classList.toggle('keyboard-open', isKeyboardOpen({ layoutHeight: win.innerHeight, viewHeight: vv.height, scale: vv.scale }));
  };
  const schedule = () => { if (!frame) frame = win.requestAnimationFrame(apply); };
  vv.addEventListener('resize', schedule);
  vv.addEventListener('scroll', schedule);
  apply();
}

// 창(대화 시트·의견 창) 위에서 손가락으로 끌 때, 창 안에 더 스크롤할 내용이 없으면 뒤 화면이 대신 스크롤되거나
// 창 전체가 고무줄처럼 튕겼다(iPhone). 그 끌기만 막는다. 창 안에서 스크롤할 수 있는 칸(대화 목록, 긴 입력칸)은
// 끝에 닿기 전까지 그대로 스크롤되고, 가로로 넘기는 것과 두 손가락 확대는 건드리지 않는다.
function scrollable(el, win) {
  if (el.scrollHeight <= el.clientHeight + 1) return false;
  const overflow = win.getComputedStyle(el).overflowY;
  return overflow === 'auto' || overflow === 'scroll' || el.tagName === 'TEXTAREA';
}

export function holdTouchScroll(container, win = window, { when = () => true } = {}) {
  let lastX = 0, lastY = 0;
  container.addEventListener('touchstart', event => {
    lastX = event.touches[0].clientX;
    lastY = event.touches[0].clientY;
  }, { passive: true });
  container.addEventListener('touchmove', event => {
    if (event.touches.length > 1 || !event.cancelable) return;
    const box = when(event);
    if (!box) return;
    const top = box === true ? container : box;
    const { clientX, clientY } = event.touches[0];
    const dx = clientX - lastX, dy = clientY - lastY;
    lastX = clientX; lastY = clientY;
    if (Math.abs(dx) > Math.abs(dy)) return;
    for (let el = event.target; el && el !== top.parentElement; el = el.parentElement) {
      if (!scrollable(el, win)) continue;
      const atTop = el.scrollTop <= 0;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      // 아래로 끌기(dy > 0)는 위쪽 내용을 본다. 그쪽으로 더 갈 수 있으면 그 칸이 스크롤한다.
      if ((dy > 0 && !atTop) || (dy < 0 && !atBottom)) return;
      break;
    }
    event.preventDefault();
  }, { passive: false });
}

// 뜬 창(<dialog>: 의견 보내기, /feedback 안내)이 열려 있는 동안 화면 어디를 끌어도 뒤 화면이 스크롤되지 않게 한다.
// 창마다 따로 걸지 않고 문서 한 곳에서 본다(창은 js/feedback.js가 필요할 때 만든다).
export function holdDialogScroll(win = window) {
  const doc = win.document;
  holdTouchScroll(doc, win, { when: () => doc.querySelector('dialog[open]') });
}
