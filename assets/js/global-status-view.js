// 해외 신청 진행 상황(track.html · 3단계) — 화면에 그릴 값. 순수 함수(브라우저 · node:test 공용).
// 서버가 주는 칸: id · status · counts · delivery · visitFrom · visitTo · receivedDate · items[lineNo · product · option · quantity · status · price].
// 줄 상태 · 오더 상태 이름은 백엔드 src/Overseas/Stage.php 와 같다. 문구는 영어(이 화면만 영어).
// 가격 · 수수료 · 결제 방법은 정해지지 않아 약속하는 문장을 두지 않는다 — 가격은 서버가 준 숫자만 보인다.

// 줄 상태 — 고객이 읽는 말
export const LINE_LABEL = {
  requested: 'Received',
  checking: 'Checking',
  available: 'Available',
  unavailable: 'Not available',
  confirmed: 'You said yes',
  declined: 'You passed',
  secured: 'Ready for you',
  handed: 'Handed over',
  canceled: 'Canceled',
};
// 꼬리표 색 — wait(회색) · ask(답할 차례) · good · off(흐리게)
const LINE_TONE = {
  requested: 'wait', checking: 'wait', available: 'ask', unavailable: 'off', confirmed: 'good',
  declined: 'off', secured: 'good', handed: 'good', canceled: 'off',
};

// 오더 상태 한 줄
export const ORDER_LINE = {
  received: 'We got your request. We will check each item.',
  reviewing: 'We are checking your items.',
  quoted: 'Some items are available. Tell us which ones you want.',
  securing: 'We are getting the items you chose.',
  ready: 'The items you chose are ready.',
  completed: 'All done. Thank you.',
  closed: 'This request is closed.',
};

export const ANSWER_LABEL = { buy: 'Yes, I want it', pass: 'No, skip it' };
export const REPLY_SENT = 'Thank you. We got your answer.';
export const REPLY_PICK = 'Please choose an answer for at least one item.';
export const LATER = 'Please try again in a little while.';
export const LOOKUP_EMPTY = 'Please enter your request number and email.';
export const LOOKUP_EMAIL = 'Please enter the email you used for this request.';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 조회 칸 화면 검사 — 통과하면 null, 아니면 { message, fields: 문제 칸('id' · 'email', 앞에서부터) } */
export function lookupCheck(id, email) {
  const fields = [];
  if (!/^[0-9a-z]{1,16}$/.test(id)) fields.push('id');
  if (!EMAIL_RE.test(email) || email.length > 254) fields.push('email');
  if (!fields.length) return null;
  return { message: !id || !email ? LOOKUP_EMPTY : (fields[0] === 'email' ? LOOKUP_EMAIL : LOOKUP_EMPTY), fields };
}

/** 「KRW 18,000」 — 원 단위 정수만. 없거나 이상하면 빈 글 */
export function priceText(price) {
  if (!Number.isInteger(price) || price < 0) return '';
  return `KRW ${String(price).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

/** 「3 items · 1 ready」 — 준비된 줄(확보 + 건넴)이 있을 때만 뒤를 붙인다 */
export function countsText(counts) {
  const c = counts || {};
  const total = Number(c.total) || 0;
  const parts = [total === 1 ? '1 item' : `${total} items`];
  if (c.secured) parts.push(`${c.secured} ready`);
  return parts.join(' · ');
}

/** 「Pickup in Korea · 2027-01-10 to 2027-01-15」 / 「Ship overseas」 */
export function deliveryText(view) {
  if (view.delivery !== 'pickup') return 'Ship overseas';
  return view.visitFrom && view.visitTo ? `Pickup in Korea · ${view.visitFrom} to ${view.visitTo}` : 'Pickup in Korea';
}

/** 화면에 그릴 값 하나로 */
export function globalStatusModel(view) {
  const items = (Array.isArray(view.items) ? view.items : []).map((it) => ({
    lineNo: it.lineNo,
    title: String(it.product || ''),
    detail: [it.option, `Qty ${it.quantity}`].filter(Boolean).join(' · '),
    label: LINE_LABEL[it.status] || '',
    tone: LINE_TONE[it.status] || 'wait',
    price: priceText(it.price),
    canAnswer: it.status === 'available',
  }));
  return {
    id: String(view.id || ''),
    line: ORDER_LINE[view.status] ?? '',
    meta: [view.receivedDate ? `Received ${view.receivedDate}` : '', countsText(view.counts), deliveryText(view)].filter(Boolean).join(' · '),
    items,
    askCount: items.filter((it) => it.canAnswer).length,
  };
}

/** 고른 답({ 줄번호: 'buy' | 'pass' }) → 서버로 보낼 answers[]. 답할 수 있는 줄만, 줄 순서대로 */
export function buildAnswers(view, picked) {
  const out = [];
  for (const it of (Array.isArray(view.items) ? view.items : [])) {
    const a = picked ? picked[it.lineNo] : undefined;
    if (it.status === 'available' && (a === 'buy' || a === 'pass')) out.push({ lineNo: it.lineNo, answer: a });
  }
  return out;
}

/** 확인 링크 주소 — 토큰이 없으면 조회 칸이 있는 페이지만 */
export function statusUrl(token, base = 'track.html') {
  return token ? `${base}?t=${encodeURIComponent(token)}` : base;
}

/** 테스트 모드(이 브라우저) — 저장한 신청 → 서버와 같은 칸. 줄은 모두 「Received」(운영자 처리가 없다) */
export function viewOfGlobalRecord(r) {
  const items = (Array.isArray(r.items) ? r.items : []).map((it, i) => ({
    lineNo: i + 1, product: String(it.product || ''), option: String(it.option || ''), quantity: Number(it.quantity) || 1, status: 'requested', price: null,
  }));
  return {
    id: r.id, status: items.length ? 'received' : 'closed',
    counts: { total: items.length, live: items.length, secured: 0, handed: 0 },
    delivery: r.delivery, visitFrom: r.visitFrom || null, visitTo: r.visitTo || null,
    receivedDate: typeof r.receivedAt === 'string' ? r.receivedAt.slice(0, 10) : null,
    items,
  };
}
