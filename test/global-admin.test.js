// 관리자 「해외 신청」 — 화면 값 · 검증(global-admin-view.js) · API 주소(admin-api.js) · 화면 연결(admin.html · admin.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LINE_STATUSES, ORDER_STATUSES, lineStatusLabel, orderStatusLabel, deliveryLabel, countsText, visitText,
  parsePrice, linePatch, adminMemoError, josaRo, josaNeun, filterOrders, isOpenOrder, safeHttpUrl, instagramUrl, mailtoUrl, globalNotes,
} from '../assets/js/global-admin-view.js';
import { createAdminClient } from '../assets/js/admin-api.js';

const order = (over = {}) => ({
  id: 'go00000001', status: 'reviewing', counts: { total: 2, live: 2, secured: 0, handed: 0 },
  delivery: 'pickup', visitFrom: '2027-01-10', visitTo: '2027-01-15', country: 'Japan', name: 'Aiko Sato', email: 'aiko@example.com',
  instagram: 'aiko.k', memo: '', adminMemo: '', proofCheckedAt: null, receivedAt: '2026-12-31T03:00:00Z', updatedAt: '2026-12-31T03:00:00Z',
  items: [
    { id: 1, lineNo: 1, product: 'https://example.com/p/1', productUrl: 'https://example.com/p/1', option: 'M', quantity: 2, budget: 'USD 80', status: 'available', source: '', costPrice: null, quotePrice: null, note: '' },
    { id: 2, lineNo: 2, product: 'Lightstick ver.3', productUrl: null, option: 'Black', quantity: 1, budget: '', status: 'requested', source: '', costPrice: null, quotePrice: null, note: '' },
  ],
  ...over,
});

test('줄 상태 9종 · 오더 상태 7종 — 백엔드(Overseas\\Stage)와 같은 이름', () => {
  assert.deepEqual(LINE_STATUSES.map((s) => s.key), ['requested', 'checking', 'available', 'unavailable', 'confirmed', 'declined', 'secured', 'handed', 'canceled']);
  assert.deepEqual(ORDER_STATUSES.map((s) => s.key), ['received', 'reviewing', 'quoted', 'securing', 'ready', 'completed', 'closed']);
  assert.equal(lineStatusLabel('secured'), '확보');
  assert.equal(orderStatusLabel('quoted'), '고객 답 대기');
  assert.equal(orderStatusLabel('new_one'), 'new_one'); // 모르는 값은 그대로 보인다(빈칸이 되지 않게)
  assert.equal(deliveryLabel('pickup'), '한국에서 수령');
  assert.equal(deliveryLabel('ship'), '해외 배송');
});

test('개수 한 줄 — 살 줄이 전체와 같으면 줄이고, 확보 · 건넴은 있을 때만', () => {
  assert.equal(countsText({ total: 3, live: 3, secured: 0, handed: 0 }), '3줄');
  assert.equal(countsText({ total: 3, live: 2, secured: 1, handed: 0 }), '3줄 · 살 줄 2 · 확보 1');
  assert.equal(countsText({ total: 2, live: 1, secured: 1, handed: 1 }), '2줄 · 살 줄 1 · 건넴 1'); // 건넨 줄을 확보에 또 세지 않는다(1차 QA)
  assert.equal(countsText({ total: 3, live: 3, secured: 3, handed: 1 }), '3줄 · 확보 2 · 건넴 1');
  assert.equal(countsText(null), '0줄');
});

test('방문 일정 — 수령일 때만', () => {
  assert.equal(visitText(order()), '2027-01-10 ~ 2027-01-15');
  assert.equal(visitText(order({ delivery: 'ship', visitFrom: null, visitTo: null })), '');
  assert.equal(visitText(order({ visitFrom: null, visitTo: null })), '일정 없음');
});

test('가격 칸 — 빈칸은 비움(null), 쉼표 · 「원」은 떼고, 정수가 아니면 거절', () => {
  assert.deepEqual(parsePrice(''), { ok: true, value: null });
  assert.deepEqual(parsePrice(' 12,000원 '), { ok: true, value: 12000 });
  assert.deepEqual(parsePrice('0'), { ok: true, value: 0 });
  assert.equal(parsePrice('100000000').ok, true);
  for (const bad of ['-1', '12.5', 'abc', '100000001', '1e3']) assert.equal(parsePrice(bad, '사입가').ok, false, bad);
  assert.match(parsePrice('abc', '사입가').error, /^사입가는 /); // 「사입가은」이 아니다(1차 QA)
  assert.match(parsePrice('abc', '알릴 가격').error, /^알릴 가격은 /);
});

test('줄 고치기 — 바뀐 칸만 보낸다 · 가격을 비우면 null', () => {
  const it = { source: '남대문', costPrice: 12000, quotePrice: null, note: '' };
  const same = linePatch(it, { source: ' 남대문 ', costPrice: '12,000', quotePrice: '', note: '' });
  assert.deepEqual([same.ok, same.changed, same.value], [true, false, {}]);
  const v = linePatch(it, { source: '공식몰', costPrice: '', quotePrice: '18000', note: '재고 3' });
  assert.deepEqual(v.value, { source: '공식몰', note: '재고 3', costPrice: null, quotePrice: 18000 });
  assert.equal(v.changed, true);
  const bad = linePatch(it, { source: 'x'.repeat(121), costPrice: '만원', quotePrice: '1', note: 'y'.repeat(501) });
  assert.equal(bad.ok, false);
  assert.deepEqual(Object.keys(bad.errors).sort(), ['costPrice', 'note', 'source']);
  assert.equal(adminMemoError('a'.repeat(500)), '');
  assert.match(adminMemoError('a'.repeat(501)), /500자/);
});

test('거르기 — 기본은 진행 중(전달 완료 · 종료 제외), 검색은 접수번호 · 이름 · 이메일 · 국가 · 상품', () => {
  const rows = [order(), order({ id: 'go00000002', status: 'completed', name: 'Ben', email: 'ben@example.com', country: 'USA' }), order({ id: 'go00000003', status: 'closed' })];
  assert.deepEqual(filterOrders(rows).map((o) => o.id), ['go00000001']);
  assert.equal(filterOrders(rows, { status: 'all' }).length, 3);
  assert.deepEqual(filterOrders(rows, { status: 'completed' }).map((o) => o.id), ['go00000002']);
  assert.deepEqual(filterOrders(rows, { status: 'all', q: 'BEN@' }).map((o) => o.id), ['go00000002']);
  assert.equal(filterOrders(rows, { status: 'all', q: 'lightstick' }).length, 3);
  assert.equal(filterOrders(rows, { status: 'all', q: 'usa' }).length, 1);
  assert.equal(filterOrders(null).length, 0);
  assert.equal(isOpenOrder({ status: 'ready' }), true);
  assert.equal(isOpenOrder({ status: 'closed' }), false);
});

test('바깥 링크 — http(s) · 인스타 아이디 · 이메일 모양일 때만 링크로 만든다', () => {
  assert.equal(safeHttpUrl('https://example.com/a'), 'https://example.com/a');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'https://a.com/x y', null, 5]) assert.equal(safeHttpUrl(bad), null);
  assert.equal(instagramUrl('aiko.k'), 'https://www.instagram.com/aiko.k/');
  for (const bad of ['', 'a/b', 'x?y=1', '../etc', null]) assert.equal(instagramUrl(bad), null);
  assert.equal(mailtoUrl('aiko@example.com'), 'mailto:aiko@example.com');
  for (const bad of ['aiko', 'a@b', 'a@b.com?bcc=x@y.com', 'a b@c.com', null]) assert.equal(mailtoUrl(bad), null);
});

test('안내 줄 문장 — 접수번호와 줄 번호만(이름 · 이메일 · 상품 · 가격 없음)', () => {
  const o = order();
  const texts = [globalNotes.lineStatus(o, o.items[0], 'secured'), globalNotes.lineSaved(o, o.items[0]), globalNotes.lineNoChange(o, o.items[1]),
    globalNotes.proof(o, true), globalNotes.proof(o, false), globalNotes.memoSaved(o), globalNotes.removed(o)];
  for (const t of texts) {
    assert.match(t, /go00000001/);
    for (const secret of ['Aiko', 'aiko@', 'example.com', 'Lightstick', 'Japan']) assert.equal(t.includes(secret), false, `${secret} in ${t}`);
  }
  assert.match(texts[0], /1번 줄을 「확보」로 바꿨습니다/);
  // 조사는 받침에 맞춘다(1차 QA — 「확보」으로 · 「고객이 사겠다」으로 가 나왔다)
  const said = Object.fromEntries(LINE_STATUSES.map((s) => [s.key, globalNotes.lineStatus(o, o.items[0], s.key).match(/」(으로|로) /)[1]]));
  assert.deepEqual(said, { requested: '으로', checking: '으로', available: '으로', unavailable: '으로', confirmed: '로', declined: '로', secured: '로', handed: '으로', canceled: '로' });
  assert.equal(josaRo('서울'), '로');
  assert.equal(josaNeun('메모'), '는');
  assert.equal(josaNeun('ABC'), '는');
  assert.match(globalNotes.lineInvalid(o, o.items[0]), /go00000001 · 1번 줄을 저장하지 않았습니다/);
});

test('관리자 API — 해외 오더 주소 넷, 키는 헤더로만', async () => {
  const KEY = `tf_${'a'.repeat(32)}`;
  const calls = [];
  const f = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ orders: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); };
  const api = createAdminClient({ baseUrl: 'https://a', key: KEY, fetchImpl: f });
  await api.listGlobalOrders();
  await api.patchGlobalOrder('go1', { proofChecked: true });
  await api.deleteGlobalOrder('../x');
  await api.patchGlobalItem(7, { status: 'secured' });
  assert.deepEqual(calls.map((c) => `${c.init.method} ${c.url}`), [
    'GET https://a/admin/global/orders',
    'PATCH https://a/admin/global/orders/go1',
    'DELETE https://a/admin/global/orders/..%2Fx',
    'PATCH https://a/admin/global/items/7',
  ]);
  assert.deepEqual(JSON.parse(calls[1].init.body), { proofChecked: true });
  assert.deepEqual(JSON.parse(calls[3].init.body), { status: 'secured' });
  for (const c of calls) { assert.equal(c.init.headers['X-TwoFlip-Key'], KEY); assert.equal(c.url.includes(KEY), false); }
});

test('관리자 화면 — 해외 신청 탭 · 자리 · 연결이 있고, 파일 올리기 칸은 없다', () => {
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  assert.match(html, /<button type="button" role="tab" id="view-global" aria-selected="false">해외 신청 <span class="count" id="count-global">—<\/span><\/button>/);
  assert.match(html, /<section id="global-view" hidden><\/section>/);
  const js = readFileSync(new URL('../assets/js/admin.js', import.meta.url), 'utf8');
  assert.match(js, /import \{ createGlobalView \} from '\.\/admin-global\.js';/);
  assert.match(js, /\$\('view-global'\)\.addEventListener\('click', \(\) => setView\('global'\)\)/);
  assert.match(js, /globalView\.reset\(\);/); // 로그아웃하면 이름 · 이메일이 든 목록을 비운다
  const view = readFileSync(new URL('../assets/js/admin-global.js', import.meta.url), 'utf8');
  assert.doesNotMatch(view, /type: 'file'|innerHTML/);
});
