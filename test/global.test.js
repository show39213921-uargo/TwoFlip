import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateGlobalRequest, validateGlobalItem, productUrlOf, globalErrorMessage, proofError, GLOBAL_LIMITS, PROOF } from '../assets/js/global-validate.js';
import { createApiClient } from '../assets/js/api.js';
import { createLocalGlobalApi, GLOBAL_STORAGE_KEY } from '../assets/js/local-api.js';
import { createLocalStore, STORAGE_KEY } from '../assets/js/local-store.js';

// 해외 고객 신청(global.html · 12-30) — 검증 규칙 · 전송 · 테스트 모드 저장 · 메뉴 연결
// 12-31: 신청 한 건에 상품 여러 줄(items[]) — 줄마다 검사하고 사유도 줄마다 준다

const item = { product: ' https://www.example.co.kr/goods/123?color=black ', option: 'M / Black', quantity: '2', budget: 'USD 200' };
const good = {
  items: [item],
  delivery: 'ship', country: 'Japan', name: 'Hana Sato', email: 'hana@example.com', instagram: '@hana.s_01', memo: '', consent: true,
};
const withItem = (over) => ({ ...good, items: [{ ...item, ...over }] });

test('모든 칸이 맞으면 통과 — 앞뒤 공백 · 인스타 @ 를 떼고 수량은 숫자로', () => {
  const r = validateGlobalRequest(good);
  assert.equal(r.ok, true);
  assert.deepEqual(r.payload, {
    items: [{
      product: 'https://www.example.co.kr/goods/123?color=black', productUrl: 'https://www.example.co.kr/goods/123?color=black',
      option: 'M / Black', quantity: 2, budget: 'USD 200',
    }],
    delivery: 'ship', visitFrom: '', visitTo: '', country: 'Japan',
    name: 'Hana Sato', email: 'hana@example.com', instagram: 'hana.s_01', memo: '', consent: true,
  });
});

test('상품 여러 줄 — 줄 순서 그대로 payload.items 에 실린다(주소 줄 · 이름 줄이 섞여도)', () => {
  const r = validateGlobalRequest({ ...good, items: [item, { product: 'Album X (ver. B)', option: 'Random', quantity: '1', budget: '' }, { ...item, quantity: 10 }] });
  assert.equal(r.ok, true);
  assert.equal(r.payload.items.length, 3);
  assert.deepEqual(r.payload.items[1], { product: 'Album X (ver. B)', productUrl: null, option: 'Random', quantity: 1, budget: '' });
  assert.equal(r.payload.items[2].quantity, 10);
  assert.equal('product' in r.payload, false); // 옛 모양(오더에 상품 하나)은 남기지 않는다
});

test('상품 여러 줄 — 사유는 줄마다 따로, 문제없는 줄은 빈 객체(화면이 순서로 맞춘다)', () => {
  const r = validateGlobalRequest({ ...good, items: [item, { product: '', option: 'M', quantity: '0', budget: '' }, item] });
  assert.equal(r.ok, false);
  assert.equal(r.payload, null);
  assert.deepEqual(Object.keys(r.errors), ['items']);
  assert.equal(r.errors.items.length, 3);
  assert.deepEqual(r.errors.items[0], {});
  assert.deepEqual(Object.keys(r.errors.items[1]).sort(), ['product', 'quantity']);
  assert.deepEqual(r.errors.items[2], {});
});

test('상품 줄 수 — 0줄 · 줄이 배열이 아님 · 10줄 초과는 itemCount 사유(줄별 사유는 내지 않는다)', () => {
  for (const items of [[], undefined, null, 'x', { 0: item }]) {
    const r = validateGlobalRequest({ ...good, items });
    assert.match(r.errors.itemCount, /at least one/, JSON.stringify(items));
    assert.equal('items' in r.errors, false);
  }
  const many = (n) => Array.from({ length: n }, () => item);
  assert.equal(validateGlobalRequest({ ...good, items: many(GLOBAL_LIMITS.itemsMax) }).ok, true);
  const over = validateGlobalRequest({ ...good, items: many(GLOBAL_LIMITS.itemsMax + 1) });
  assert.match(over.errors.itemCount, /10 items or fewer/);
  assert.equal('items' in over.errors, false);
});

test('상품 줄이 객체가 아니어도 죽지 않는다 — 필수 칸 사유로 돌려준다', () => {
  for (const bad of [null, 'x', 3, []]) assert.deepEqual(Object.keys(validateGlobalItem(bad).errors).sort(), ['option', 'product', 'quantity']);
  assert.equal(validateGlobalRequest({ ...good, items: [null] }).ok, false);
});

test('상품 칸은 주소가 아니어도 받는다(이름) — 그때 productUrl 은 null', () => {
  const r = validateGlobalRequest(withItem({ product: 'Brand X wool coat 2026 FW' }));
  assert.equal(r.ok, true);
  assert.equal(r.payload.items[0].productUrl, null);
  assert.equal(productUrlOf('javascript:alert(1)'), null);
  assert.equal(productUrlOf('https://localhost'), null);
  assert.equal(productUrlOf('https://a.com/x y'), null);
});

test('선택 칸(예산 · 인스타 · 메모)은 비워도 통과', () => {
  const r = validateGlobalRequest({ ...withItem({ budget: '' }), instagram: '', memo: '' });
  assert.equal(r.ok, true);
  assert.equal(r.payload.instagram, '');
});

test('빈 신청서 — 필수 칸마다 사유, 선택 칸에는 없음', () => {
  const r = validateGlobalRequest({});
  assert.equal(r.ok, false);
  assert.deepEqual(Object.keys(r.errors).sort(), ['consent', 'country', 'delivery', 'email', 'itemCount', 'name']);
  assert.equal(r.payload, null);
  // 화면의 처음 상태 — 빈 줄 하나(수량 칸만 1)
  const one = validateGlobalRequest({ items: [{ product: '', option: '', quantity: '1', budget: '' }] });
  assert.deepEqual(Object.keys(one.errors).sort(), ['consent', 'country', 'delivery', 'email', 'items', 'name']);
  assert.deepEqual(Object.keys(one.errors.items[0]).sort(), ['option', 'product']);
});

test('수량은 1 ~ 10 정수만', () => {
  for (const q of ['0', '11', '1.5', '-1', 'two', '']) assert.ok(validateGlobalRequest(withItem({ quantity: q })).errors.items[0].quantity, q);
  for (const q of ['1', '10', 3]) assert.equal(validateGlobalRequest(withItem({ quantity: q })).ok, true, String(q));
});

test('이메일 · 인스타 아이디 · 받는 방법 모양 검사', () => {
  for (const e of ['hana', 'hana@', 'hana@example', 'ha na@example.com', `${'a'.repeat(GLOBAL_LIMITS.email)}@example.com`]) assert.ok(validateGlobalRequest({ ...good, email: e }).errors.email, e);
  for (const i of ['hana sato', 'https://instagram.com/hana', 'a'.repeat(31)]) assert.ok(validateGlobalRequest({ ...good, instagram: i }).errors.instagram, i);
  assert.ok(validateGlobalRequest({ ...good, delivery: 'drone' }).errors.delivery);
  assert.equal(validateGlobalRequest({ ...good, delivery: 'ship' }).ok, true);
});

// 한국에서 수령 — 방문 일정과 증빙 파일(사 둔 뒤 찾으러 오지 않는 일을 줄이려는 것)
const ticket = { name: 'e-ticket.pdf', size: 120000, type: 'application/pdf' };
const pickup = { ...good, delivery: 'pickup', visitFrom: '2027-02-10', visitTo: '2027-02-15', proof: ticket };
const opts = { today: '2026-12-30' };

test('한국에서 수령 — 방문 일정 · 증빙이 다 있으면 통과, 날짜가 payload 에 실린다(파일은 payload 밖)', () => {
  const r = validateGlobalRequest(pickup, opts);
  assert.equal(r.ok, true);
  assert.equal(r.payload.visitFrom, '2027-02-10');
  assert.equal(r.payload.visitTo, '2027-02-15');
  assert.equal('proof' in r.payload, false);
});

test('한국에서 수령 — 날짜 · 파일이 없으면 세 칸에 사유', () => {
  const r = validateGlobalRequest({ ...good, delivery: 'pickup' }, opts);
  assert.deepEqual(Object.keys(r.errors).sort(), ['proof', 'visitFrom', 'visitTo']);
});

test('한국에서 수령 — 출국이 도착보다 앞이거나 이미 지난 일정이면 거절', () => {
  assert.match(validateGlobalRequest({ ...pickup, visitTo: '2027-02-09' }, opts).errors.visitTo, /before/);
  assert.match(validateGlobalRequest({ ...pickup, visitFrom: '2026-12-01', visitTo: '2026-12-20' }, opts).errors.visitTo, /passed/);
  assert.equal(validateGlobalRequest({ ...pickup, visitFrom: '2026-12-28', visitTo: '2026-12-30' }, opts).ok, true);
  assert.ok(validateGlobalRequest({ ...pickup, visitFrom: '10/02/2027' }, opts).errors.visitFrom);
});

test('증빙 파일 — PDF · JPG · PNG, 5MB 이하, 빈 파일 아님', () => {
  assert.equal(proofError(ticket), '');
  assert.equal(proofError({ name: 'a.jpg', size: PROOF.maxBytes, type: 'image/jpeg' }), '');
  assert.match(proofError(null), /attach/);
  assert.match(proofError({ name: 'a.exe', size: 10, type: 'application/x-msdownload' }), /PDF, JPG or PNG/);
  assert.match(proofError({ name: 'a.png', size: 0, type: 'image/png' }), /empty/);
  assert.match(proofError({ name: 'a.png', size: PROOF.maxBytes + 1, type: 'image/png' }), /under 5 MB/);
});

test('해외 배송이면 방문 일정 · 파일을 보지 않고, 보내 온 날짜도 버린다', () => {
  const r = validateGlobalRequest({ ...good, visitFrom: 'x', visitTo: '2027-02-15', proof: null }, opts);
  assert.equal(r.ok, true);
  assert.equal(r.payload.visitFrom, '');
  assert.equal(r.payload.visitTo, '');
});

test('길이 제한을 넘으면 그 칸에 사유', () => {
  const L = GLOBAL_LIMITS;
  const over = { country: L.country, name: L.name, memo: L.memo };
  for (const [k, n] of Object.entries(over)) assert.ok(validateGlobalRequest({ ...good, [k]: 'x'.repeat(n + 1) }).errors[k], k);
  const overItem = { product: L.product, option: L.option, budget: L.budget };
  for (const [k, n] of Object.entries(overItem)) assert.ok(validateGlobalRequest(withItem({ [k]: 'x'.repeat(n + 1) })).errors.items[0][k], k);
});

test('동의하지 않으면 통과하지 않는다 · 봇 함정이 채워지면 spam', () => {
  assert.ok(validateGlobalRequest({ ...good, consent: 'yes' }).errors.consent);
  const r = validateGlobalRequest({ ...good, website: 'http://spam' });
  assert.equal(r.spam, true);
  assert.equal(r.ok, false);
});

test('전송 실패 문구는 영어 — 종류별 한 문장', () => {
  assert.match(globalErrorMessage({ kind: 'network' }), /connection/);
  assert.match(globalErrorMessage({ kind: 'http', status: 429 }), /Too many/);
  assert.match(globalErrorMessage({ kind: 'config' }), /not open/);
  for (const e of [null, { kind: 'http', status: 500 }, { kind: 'invalid_response' }]) assert.doesNotMatch(globalErrorMessage(e), /[가-힣]/);
});

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('전송 → POST {base}/global/applications, 응답에 id 가 없으면 접수로 보지 않는다', async () => {
  const calls = [];
  const api = createApiClient({ baseUrl: 'https://api.test/', fetchImpl: async (url, init) => { calls.push({ url, init }); return json(201, { id: 'g1' }); } });
  const r = await api.submitGlobalApplication({ product: 'x' });
  assert.equal(r.ok, true);
  assert.equal(calls[0].url, 'https://api.test/global/applications');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { product: 'x' });

  const noId = createApiClient({ baseUrl: 'https://api.test', fetchImpl: async () => json(200, {}) });
  assert.equal((await noId.submitGlobalApplication({})).error.kind, 'invalid_response');
});

test('증빙 파일이 있으면 multipart 로 — data(JSON 문자열) + proof(파일), Content-Type 은 직접 붙이지 않는다', async () => {
  const calls = [];
  const api = createApiClient({ baseUrl: 'https://api.test', fetchImpl: async (url, init) => { calls.push({ url, init }); return json(201, { id: 'g2' }); } });
  const file = new File(['%PDF-1.4'], 'e-ticket.pdf', { type: 'application/pdf' });
  const r = await api.submitGlobalApplication({ product: 'x', delivery: 'pickup' }, file);
  assert.equal(r.ok, true);
  const { body, headers } = calls[0].init;
  assert.ok(body instanceof FormData);
  assert.deepEqual(JSON.parse(body.get('data')), { product: 'x', delivery: 'pickup' });
  assert.equal(body.get('proof').name, 'e-ticket.pdf');
  assert.equal('Content-Type' in headers, false);
});

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}

test('테스트 모드 — KREAM 신청과 다른 자리에 저장한다(관리자 「이 브라우저」 목록에 섞이지 않게)', async () => {
  assert.notEqual(GLOBAL_STORAGE_KEY, STORAGE_KEY);
  const storage = memoryStorage();
  const api = createLocalGlobalApi({ store: createLocalStore(storage, GLOBAL_STORAGE_KEY), now: () => Date.UTC(2026, 11, 30), newId: () => 'abcd1234' });
  const r = await api.submitGlobalApplication(validateGlobalRequest(good).payload);
  assert.deepEqual(r.data, { id: 'abcd1234', status: 'received', receivedAt: '2026-12-30T00:00:00.000Z' });
  assert.equal(storage.getItem(STORAGE_KEY), null);
  const rows = JSON.parse(storage.getItem(GLOBAL_STORAGE_KEY));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, 'hana@example.com');
  assert.equal(rows[0].items.length, 1); // 오더 하나에 줄이 그대로 담긴다
  assert.equal(rows[0].items[0].quantity, 2);
  assert.equal(rows[0].source, 'demo');
  assert.equal(rows[0].proof, null);
});

test('테스트 모드 — 증빙 파일은 이름 · 크기 · 종류만 남긴다(내용은 저장하지 않는다)', async () => {
  const storage = memoryStorage();
  const api = createLocalGlobalApi({ store: createLocalStore(storage, GLOBAL_STORAGE_KEY), newId: () => 'abcd5678' });
  await api.submitGlobalApplication(validateGlobalRequest(pickup, opts).payload, new File(['secret-bytes'], 'e-ticket.pdf', { type: 'application/pdf' }));
  const raw = storage.getItem(GLOBAL_STORAGE_KEY);
  assert.deepEqual(JSON.parse(raw)[0].proof, { name: 'e-ticket.pdf', size: 12, type: 'application/pdf' });
  assert.equal(raw.includes('secret-bytes'), false);
});

// 메뉴 연결 — 한국어 페이지 5개 헤더에 Global 이 있고(좁은 화면에서는 숨김), global.html 은 영어 화면이다
const KO_PAGES = ['index.html', 'about.html', 'shop.html', 'status.html', '404.html'];

for (const page of KO_PAGES) {
  test(`${page} 헤더 메뉴에 Global 링크가 있다`, () => {
    const nav = readFileSync(page, 'utf8').match(/<nav class="header-nav"[^>]*>([\s\S]*?)<\/nav>/)[1];
    const href = page === '404.html' ? '/global.html' : 'global.html';
    assert.ok(nav.includes(`<a class="nav-link nav-global" href="${href}" lang="en">Global</a>`));
  });
}

test('헤더 Global 은 560px 이하에서 숨긴다 — 375 첫 화면 헤더 한 줄을 지킨다', () => {
  assert.match(readFileSync('assets/css/app.css', 'utf8'), /@media \(max-width: 560px\) \{ \.nav-global \{ display: none; \} \}/);
});

test('global.html — 영어 화면 · 본문 바로가기 · 푸터 다섯(지금 페이지만 aria-current) · 닫힘 안내 자리', () => {
  const html = readFileSync('global.html', 'utf8');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<body[^>]*>\s*<a class="skip-link" href="#top">Skip to content<\/a>/);
  assert.match(html, /<main id="top" tabindex="-1">/);
  const foot = html.match(/<nav class="footer-nav"[^>]*>([\s\S]*?)<\/nav>/)[1];
  const links = [...foot.matchAll(/<a\s+([^>]*)>/g)].map(([, a]) => ({ href: a.match(/href="([^"]*)"/)[1], current: /aria-current="page"/.test(a) }));
  assert.deepEqual(links.map((l) => l.href), ['./', 'about.html', 'shop.html', 'status.html', 'global.html']);
  assert.deepEqual(links.filter((l) => l.current).map((l) => l.href), ['global.html']);
  assert.match(html, /id="global-closed" hidden/);
  assert.match(html, /<div id="g-pickup" hidden>/);
  // 상품 줄 — 틀(template) 하나 + 줄이 들어갈 자리 + 추가 버튼. 줄 칸에는 id 를 적지 않는다(줄마다 global.js 가 붙인다 — 겹치는 id 금지)
  const tpl = html.match(/<template id="g-item-tpl">([\s\S]*?)<\/template>/)[1];
  for (const name of ['product', 'option', 'quantity', 'budget']) {
    assert.match(tpl, new RegExp(`<input name="${name}"`), name);
    assert.match(tpl, new RegExp(`data-error-for="${name}"`), name);
    assert.equal(html.split(`name="${name}"`).length - 1, 1, `${name} 은 틀 안에만`);
  }
  assert.doesNotMatch(tpl, /\sid="/);
  assert.match(html, /<div id="g-items"><\/div>/);
  assert.match(html, /<button type="button" class="btn btn-outline" id="g-add"/);
  assert.match(html, /data-error-for="itemCount"/);
  assert.match(html, /id="global-done-count"/);
  assert.doesNotMatch(html, /name="product"[^>]*inputmode="url"/); // iOS URL 자판에는 스페이스 키가 없다 — 상품 이름도 받는 칸
  for (const name of ['product', 'option', 'quantity', 'budget', 'delivery', 'visitFrom', 'visitTo', 'proof', 'country', 'name', 'email', 'instagram', 'memo', 'website', 'consent']) {
    assert.match(html, new RegExp(`name="${name}"`), name);
  }
});

test('완료 · 닫힘 카드 — 문장은 제목처럼 왼쪽, 버튼 위에 여백(문장과 버튼이 붙지 않게)', () => {
  const css = readFileSync('assets/css/app.css', 'utf8');
  assert.match(css, /#global-done \.st-line, #global-closed \.st-line \{ text-align: left; margin-top: var\(--sp-2\); \}/);
  assert.match(css, /#global-done \.btn \{ margin-top: var\(--sp-5\); \}/);
  assert.match(css, /\.st-line \{ margin: 0; text-align: center;/); // 진행 상황 화면(status.html)은 그대로
});

test('해외 신청은 기본으로 닫혀 있다 — GLOBAL_OPEN 은 백엔드가 올라간 뒤에만 켠다', () => {
  assert.match(readFileSync('assets/js/config.js', 'utf8'), /const GLOBAL_OPEN = false;/);
});
