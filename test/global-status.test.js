// 해외 신청 진행 상황(track.html · 3단계) — 화면 값(global-status-view.js) · API 주소(api.js) · 테스트 모드(local-api.js) · 화면 연결.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LINE_LABEL, ORDER_LINE, ANSWER_LABEL, LOOKUP_EMPTY, LOOKUP_EMAIL,
  lookupCheck, priceText, countsText, deliveryText, globalStatusModel, buildAnswers, statusUrl, viewOfGlobalRecord,
} from '../assets/js/global-status-view.js';
import { customerLink, globalNotes } from '../assets/js/global-admin-view.js';
import { createApiClient } from '../assets/js/api.js';
import { createLocalGlobalApi, GLOBAL_STORAGE_KEY } from '../assets/js/local-api.js';
import { createLocalStore } from '../assets/js/local-store.js';

const view = (over = {}) => ({
  id: 'go00000001', status: 'quoted', counts: { total: 3, live: 2, secured: 0, handed: 0 },
  delivery: 'pickup', visitFrom: '2027-01-10', visitTo: '2027-01-15', receivedDate: '2026-12-31',
  items: [
    { lineNo: 1, product: 'https://example.com/p/1', option: 'M', quantity: 2, status: 'available', price: 18000 },
    { lineNo: 2, product: 'Lightstick ver.3', option: 'Black', quantity: 1, status: 'available', price: null },
    { lineNo: 3, product: 'Photo card set', option: '', quantity: 1, status: 'unavailable', price: null },
  ],
  ...over,
});

test('줄 상태 9종 · 오더 상태 7종에 모두 영어 문구가 있다 — 백엔드(Overseas\\Stage)와 같은 이름', () => {
  assert.deepEqual(Object.keys(LINE_LABEL), ['requested', 'checking', 'available', 'unavailable', 'confirmed', 'declined', 'secured', 'handed', 'canceled']);
  assert.deepEqual(Object.keys(ORDER_LINE), ['received', 'reviewing', 'quoted', 'securing', 'ready', 'completed', 'closed']);
  for (const text of [...Object.values(LINE_LABEL), ...Object.values(ORDER_LINE), ...Object.values(ANSWER_LABEL)]) {
    assert.match(text, /^[\x20-\x7E]+$/, text); // 영어 화면 — 한글이 섞이지 않는다
  }
});

test('가격 · 수수료 · 결제를 약속하는 말이 화면 문구에 없다(결정 전)', () => {
  // 페이지는 보이는 글만 본다(주석 · 태그 · class 이름은 뺀다)
  const shown = readFileSync('track.html', 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, ' ');
  const all = [...Object.values(LINE_LABEL), ...Object.values(ORDER_LINE), shown].join('\n');
  assert.doesNotMatch(all, /\b(fee|free|refund|deposit|pay(ment)?|paypal|card|within \d|hours?|days?)\b/i);
});

test('조회 칸 화면 검사 — 빈 칸 · 이메일 모양 · 접수번호 모양', () => {
  assert.equal(lookupCheck('go1a2b3c4d', 'a@b.co'), null);
  assert.deepEqual(lookupCheck('', ''), { message: LOOKUP_EMPTY, fields: ['id', 'email'] });
  assert.deepEqual(lookupCheck('go1a2b3c4d', 'not-an-email'), { message: LOOKUP_EMAIL, fields: ['email'] });
  assert.deepEqual(lookupCheck('GO 1', 'a@b.co'), { message: LOOKUP_EMPTY, fields: ['id'] });
  assert.deepEqual(lookupCheck('go1', `${'a'.repeat(250)}@b.co`).fields, ['email']);
});

test('가격은 「KRW 18,000」 — 없거나 정수가 아니면 빈 글', () => {
  assert.equal(priceText(18000), 'KRW 18,000');
  assert.equal(priceText(0), 'KRW 0');
  assert.equal(priceText(1234567), 'KRW 1,234,567');
  for (const bad of [null, undefined, '18000', 18000.5, -1, NaN]) assert.equal(priceText(bad), '');
});

test('개수 · 받는 방법 한 줄', () => {
  assert.equal(countsText({ total: 1, live: 1, secured: 0, handed: 0 }), '1 item');
  assert.equal(countsText({ total: 3, live: 2, secured: 1, handed: 0 }), '3 items · 1 ready');
  assert.equal(countsText(null), '0 items');
  assert.equal(deliveryText(view()), 'Pickup in Korea · 2027-01-10 to 2027-01-15');
  assert.equal(deliveryText(view({ visitFrom: null })), 'Pickup in Korea');
  assert.equal(deliveryText(view({ delivery: 'ship' })), 'Ship overseas');
});

test('화면 값 — 줄마다 제목 · 옵션과 수량 · 상태 말 · 가격 · 답할 수 있는지', () => {
  const m = globalStatusModel(view());
  assert.equal(m.id, 'go00000001');
  assert.equal(m.line, ORDER_LINE.quoted);
  assert.equal(m.meta, 'Received 2026-12-31 · 3 items · Pickup in Korea · 2027-01-10 to 2027-01-15');
  assert.deepEqual(m.items.map((it) => [it.lineNo, it.detail, it.label, it.tone, it.price, it.canAnswer]), [
    [1, 'M · Qty 2', 'Available', 'ask', 'KRW 18,000', true],
    [2, 'Black · Qty 1', 'Available', 'ask', '', true],
    [3, 'Qty 1', 'Not available', 'off', '', false],
  ]);
  assert.equal(m.askCount, 2);
  assert.equal(globalStatusModel(view({ status: 'nope', items: null })).line, '');
  assert.equal(globalStatusModel(view({ items: [{ lineNo: 1, product: 'x', option: '', quantity: 1, status: 'weird', price: 1 }] })).items[0].label, '');
});

test('보낼 답 — 답할 수 있는 줄에서 고른 것만, 줄 순서대로', () => {
  assert.deepEqual(buildAnswers(view(), { 2: 'pass', 1: 'buy', 3: 'buy', 9: 'buy' }), [{ lineNo: 1, answer: 'buy' }, { lineNo: 2, answer: 'pass' }]);
  assert.deepEqual(buildAnswers(view(), { 1: 'maybe' }), []);
  assert.deepEqual(buildAnswers(view(), null), []);
});

test('확인 링크 주소 — 토큰이 없으면 조회 칸이 있는 페이지만', () => {
  assert.equal(statusUrl('go00000001.abcDEF_-0123456789abcdefghijklmn'), 'track.html?t=go00000001.abcDEF_-0123456789abcdefghijklmn');
  assert.equal(statusUrl(undefined), 'track.html');
  assert.equal(statusUrl(''), 'track.html');
});

test('관리자 — 고객 확인 링크는 서버가 준 토큰으로만 만든다(모양이 다르면 버튼을 그리지 않는다)', () => {
  const t = 'go00000001.abcDEF_-0123456789abcdefghijklmn';
  assert.equal(customerLink({ statusToken: t }, 'https://twoflip.u-argo.com/admin.html?x=1#top'), `https://twoflip.u-argo.com/track.html?t=${t}`);
  for (const bad of [undefined, '', 'go00000001', 'javascript:alert(1)', 'a.b c', 123]) assert.equal(customerLink({ statusToken: bad }, 'https://twoflip.u-argo.com/admin.html'), '');
  assert.equal(customerLink(null, 'https://twoflip.u-argo.com/admin.html'), '');
  // 안내 줄에는 접수번호만 — 링크 · 토큰은 나오지 않는다
  assert.equal(globalNotes.linkCopied({ id: 'go00000001', statusToken: t }), '해외 신청 go00000001 — 고객 확인 링크를 복사했습니다.');
  assert.doesNotMatch(globalNotes.linkCopyFailed({ id: 'go00000001', statusToken: t }), /abcDEF/);
});

test('API — 세 주소 모두 POST, 토큰 · 이메일은 본문으로만', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => view() }; };
  const api = createApiClient({ baseUrl: 'https://api.example.com/', fetchImpl });
  await api.globalStatus('go1.sig');
  await api.globalStatusLookup('go1', 'a@b.co');
  await api.globalStatusReply({ t: 'go1.sig' }, [{ lineNo: 1, answer: 'buy' }]);
  assert.deepEqual(calls.map((c) => [c.init.method, c.url]), [
    ['POST', 'https://api.example.com/global/status/view'],
    ['POST', 'https://api.example.com/global/status/lookup'],
    ['POST', 'https://api.example.com/global/status/reply'],
  ]);
  assert.deepEqual(calls.map((c) => JSON.parse(c.init.body)), [
    { t: 'go1.sig' }, { id: 'go1', email: 'a@b.co' }, { t: 'go1.sig', answers: [{ lineNo: 1, answer: 'buy' }] },
  ]);
  for (const c of calls) assert.doesNotMatch(c.url, /sig|@/);
});

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}

test('테스트 모드 — 이 브라우저의 신청을 토큰 · 접수번호 + 이메일로 본다. 이름 · 이메일은 보기 칸에 없다', async () => {
  const api = createLocalGlobalApi({ store: createLocalStore(memoryStorage(), GLOBAL_STORAGE_KEY), now: () => Date.UTC(2026, 11, 31, 3), newId: () => 'abcd1234' });
  const sent = await api.submitGlobalApplication({
    items: [{ product: 'Lightstick', productUrl: null, option: 'Black', quantity: 2, budget: '' }],
    delivery: 'ship', visitFrom: '', visitTo: '', country: 'Japan', name: 'Hana', email: 'Hana@Example.com', instagram: '', memo: '', consent: true,
  });
  const byToken = await api.globalStatus(sent.data.statusToken);
  assert.deepEqual(byToken.data, {
    id: 'abcd1234', status: 'received', counts: { total: 1, live: 1, secured: 0, handed: 0 },
    delivery: 'ship', visitFrom: null, visitTo: null, receivedDate: '2026-12-31',
    items: [{ lineNo: 1, product: 'Lightstick', option: 'Black', quantity: 2, status: 'requested', price: null }],
  });
  assert.deepEqual((await api.globalStatusLookup(' ABCD1234 ', 'hana@example.com ')).data, byToken.data);
  assert.equal((await api.globalStatusLookup('abcd1234', 'x@example.com')).error.status, 404);
  assert.equal((await api.globalStatus('abcd1234.sig')).error.code, 'not_found');
  assert.equal((await api.globalStatusReply({ t: 'abcd1234.demo' }, [])).error.code, 'reply_not_open');
  assert.deepEqual(Object.keys(viewOfGlobalRecord({ id: 'x', items: 'bad', delivery: 'ship' })), ['id', 'status', 'counts', 'delivery', 'visitFrom', 'visitTo', 'receivedDate', 'items']);
});

test('track.html — 영어 화면 · 검색 제외 · 주소 안 넘김 · 본문 바로가기 · 조회 칸과 결과 자리', () => {
  const html = readFileSync('track.html', 'utf8');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  assert.match(html, /<body[^>]*>\s*<a class="skip-link" href="#top">Skip to content<\/a>/);
  assert.match(html, /<script type="module" src="assets\/js\/global-status\.js"><\/script>/);
  for (const id of ['gs-form', 'gs-id', 'gs-email', 'gs-error', 'gs-submit', 'gs-result', 'gs-title', 'gs-meta', 'gs-line', 'gs-items', 'gs-ask', 'gs-ask-err', 'gs-send', 'gs-sent', 'demo-banner']) {
    assert.equal(html.split(`id="${id}"`).length - 1, 1, id);
  }
  assert.match(html, /id="gs-result"[^>]* hidden>/);
  assert.match(html, /id="gs-ask" hidden>/);
  const foot = html.match(/<nav class="footer-nav"[^>]*>([\s\S]*?)<\/nav>/)[1];
  assert.deepEqual([...foot.matchAll(/href="([^"]*)"/g)].map((m) => m[1]), ['./', 'about.html', 'shop.html', 'status.html', 'global.html']);
  assert.doesNotMatch(foot, /aria-current/); // 메뉴에 없는 페이지 — 지금 페이지 표시 없음
});

test('화면 연결 — 신청서 완료 카드와 안내 줄에서 진행 상황으로 간다 · 외부 글은 textContent 로만', () => {
  const html = readFileSync('global.html', 'utf8');
  assert.match(html, /<a class="btn btn-primary btn-block" id="global-done-track" href="track\.html">Track this request<\/a>/);
  assert.match(html, /Already sent a request\? <a href="track\.html">Track it here<\/a>\./);
  assert.match(readFileSync('assets/js/global.js', 'utf8'), /\$\('global-done-track'\)\.href = statusUrl\(res\.data\.statusToken\)/);
  const js = readFileSync('assets/js/global-status.js', 'utf8');
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|document\.write/);
  assert.match(js, /url\.searchParams\.delete\('t'\)/); // 토큰은 읽자마자 주소창에서 지운다
  const admin = readFileSync('assets/js/admin-global.js', 'utf8');
  assert.match(admin, /customerLink\(o, location\.href\)/);
  assert.match(admin, /navigator\.clipboard\.writeText\(linkUrl\)/);
});
