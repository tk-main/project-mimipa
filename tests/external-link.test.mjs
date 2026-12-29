import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { link, aboutDuty } from '../js/view.js';

test('새 창 링크는 글자 (새 창) 대신 아이콘을 쓰고, 화면 읽기용 안내는 남긴다', () => {
  for (const html of [link('https://www.mma.go.kr', '병무청'), aboutDuty({ 군: '육군', 특기명: '보병' }), readFileSync(new URL('../index.html', import.meta.url), 'utf8')]) {
    assert.doesNotMatch(html.replace(/<span class="sr-only">[^<]*<\/span>/g, ''), /\(새 ?창\)/);
    assert.match(html, /<svg class="ext-icon" aria-hidden="true"/);
    assert.match(html, /<span class="sr-only">\(새 창에서 열림\)<\/span>/);
  }
});

test('army duty link goes to the exact recruit-type list and points at the specialty number', async () => {
  const { dutyLink } = await import('../js/view.js');
  const tech = dutyLink({ 군: '육군', 모집구분: '기술행정병', 특기코드: '171.101', 특기명: '전술통신장비운용/정비' });
  assert.equal(tech.url, 'https://mma.go.kr/conscription/recruit_service/procedure/army/S_board_text.do?mc=mma0000388&gun_gbcd=1&mojip_gbcd=1#:~:text=171.101');
  assert.match(dutyLink({ 군: '육군', 모집구분: '취업맞춤특기병', 특기코드: 'S171.101' }).url, /mojip_gbcd=C#:~:text=S171\.101$/);
  assert.match(dutyLink({ 군: '육군', 모집구분: '임기제부사관', 특기코드: 'B121.101' }).url, /mojip_gbcd=9#/);
  assert.equal(dutyLink({ 군: '육군', 모집구분: '동반입대병', 특기코드: 'A0001' }), null);
  assert.equal(dutyLink({ 군: '해군', 모집구분: '일반기술/전문기술병', 특기코드: '11.05' }), null);
  assert.match(aboutDuty({ 군: '육군', 모집구분: '기술행정병', 특기코드: '171.101', 특기명: '전술통신장비운용/정비' }), /특기번호 <strong>171\.101<\/strong>/);
});
