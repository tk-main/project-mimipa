import test from 'node:test';
import assert from 'node:assert/strict';
import { isKeyboardOpen } from '../js/viewport.js';

test('키보드: 보이는 칸이 크게 줄면 키보드로 본다', () => {
  assert.equal(isKeyboardOpen({ layoutHeight: 750, viewHeight: 420 }), true);
});
test('키보드: 주소창이 접히고 펴지는 정도의 차이는 키보드가 아니다', () => {
  assert.equal(isKeyboardOpen({ layoutHeight: 750, viewHeight: 680 }), false);
});
test('키보드: 두 손가락 확대로 보이는 칸이 준 것은 키보드가 아니다', () => {
  assert.equal(isKeyboardOpen({ layoutHeight: 750, viewHeight: 375, scale: 2 }), false);
});
