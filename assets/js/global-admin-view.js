// 관리자 「해외 신청」 — 화면 값 · 검증(순수 함수). DOM 은 admin-global.js.
// 계약은 docs/api-contract.md 「관리자 — 해외 오더」. 줄 상태 9종과 오더 상태 7종은 백엔드(Overseas\Stage)와 같은 이름이다.
// 오더 상태는 서버가 줄에서 계산해 준다 — 화면은 이름만 붙인다(여기서 다시 계산하지 않는다).

export const LINE_STATUSES = [
  { key: 'requested', label: '신청됨' },
  { key: 'checking', label: '확인 중' },
  { key: 'available', label: '구할 수 있음' },
  { key: 'unavailable', label: '못 구함' },
  { key: 'confirmed', label: '고객이 사겠다' },
  { key: 'declined', label: '고객이 안 산다' },
  { key: 'secured', label: '확보' },
  { key: 'handed', label: '건넴' },
  { key: 'canceled', label: '취소' },
];

export const ORDER_STATUSES = [
  { key: 'received', label: '새 신청' },
  { key: 'reviewing', label: '확인 중' },
  { key: 'quoted', label: '고객 답 대기' },
  { key: 'securing', label: '사는 중' },
  { key: 'ready', label: '전부 확보' },
  { key: 'completed', label: '전달 완료' },
  { key: 'closed', label: '종료' },
];

// 끝난 오더 — 「진행 중」 거르기에서 뺀다
const DONE = ['completed', 'closed'];
export const isOpenOrder = (o) => !DONE.includes(o && o.status);

const labelOf = (list, key) => (list.find((s) => s.key === key) || {}).label || String(key ?? '');
export const lineStatusLabel = (key) => labelOf(LINE_STATUSES, key);
export const orderStatusLabel = (key) => labelOf(ORDER_STATUSES, key);
export const deliveryLabel = (key) => (key === 'pickup' ? '한국에서 수령' : key === 'ship' ? '해외 배송' : String(key ?? ''));

// 조사 — 앞말의 받침에 맞춘다(「확보」로 · 「건넴」으로, 사입가는 · 가격은). 한글이 아니면 받침 없는 쪽으로
const batchim = (word) => { const c = String(word).charCodeAt(String(word).length - 1); return c >= 0xAC00 && c <= 0xD7A3 ? (c - 0xAC00) % 28 : 0; };
export const josaRo = (word) => (batchim(word) === 0 || batchim(word) === 8 ? '로' : '으로'); // ㄹ 받침도 「로」
export const josaNeun = (word) => (batchim(word) === 0 ? '는' : '은');

// 고객 확인 링크(3단계) — 서버가 오더마다 주는 statusToken 으로 만든다. 토큰이 없거나 모양이 다르면 빈 글(버튼을 그리지 않는다)
export function customerLink(order, pageUrl) {
  const t = order && order.statusToken;
  if (typeof t !== 'string' || !/^[0-9a-z]{1,16}\.[A-Za-z0-9_-]{8,64}$/.test(t)) return '';
  try { return new URL(`track.html?t=${encodeURIComponent(t)}`, pageUrl).href; } catch { return ''; }
}

export const ADMIN_GLOBAL_LIMITS = { adminMemo: 500, source: 120, note: 500, priceMax: 100000000 };

// 「3줄 · 살 줄 2 · 확보 1」 — 살 줄이 전체와 같으면 줄이고, 확보 · 건넴은 있을 때만.
// 서버의 secured 는 건넨 줄까지 센 값이라, 화면에서는 「확보(아직 안 건넴)」와 「건넴」으로 나눠 보인다(1차 QA — 한 줄이 두 번 세어져 보였다)
export function countsText(counts) {
  const c = counts || {};
  const total = Number(c.total) || 0;
  const live = Number(c.live) || 0;
  const parts = [`${total}줄`];
  if (live !== total) parts.push(`살 줄 ${live}`);
  const handed = Number(c.handed) || 0;
  const held = Math.max(0, (Number(c.secured) || 0) - handed);
  if (held) parts.push(`확보 ${held}`);
  if (handed) parts.push(`건넴 ${handed}`);
  return parts.join(' · ');
}

// 방문 일정 한 줄 — 수령이 아니면 ''
export function visitText(o) {
  if (!o || o.delivery !== 'pickup') return '';
  return o.visitFrom && o.visitTo ? `${o.visitFrom} ~ ${o.visitTo}` : '일정 없음';
}

// 가격 칸 — '' 는 비움(null), 숫자와 쉼표만. { ok, value } | { ok:false, error }
export function parsePrice(text, label = '가격') {
  const s = String(text ?? '').trim().replace(/[,\s]/g, '').replace(/원$/, '');
  if (s === '') return { ok: true, value: null };
  if (!/^\d{1,9}$/.test(s) || Number(s) > ADMIN_GLOBAL_LIMITS.priceMax) return { ok: false, error: `${label}${josaNeun(label)} 0 이상의 정수(원)로 적어 주세요.` };
  return { ok: true, value: Number(s) };
}

// 줄 고치기 — 바뀐 칸만 보낸다. form: { source, costPrice, quotePrice, note }(글자 그대로)
export function linePatch(before, form) {
  const L = ADMIN_GLOBAL_LIMITS;
  const errors = {};
  const value = {};
  for (const [key, max, label] of [['source', L.source, '구매처'], ['note', L.note, '메모']]) {
    const now = String(form[key] ?? '').trim();
    if (now.length > max) errors[key] = `${label}${josaNeun(label)} ${max}자 이내로 적어 주세요.`;
    else if (now !== String(before[key] ?? '')) value[key] = now;
  }
  for (const [key, label] of [['costPrice', '사입가'], ['quotePrice', '알릴 가격']]) {
    const p = parsePrice(form[key], label);
    if (!p.ok) errors[key] = p.error;
    else if (p.value !== (before[key] ?? null)) value[key] = p.value;
  }
  return { ok: !Object.keys(errors).length, errors, value, changed: Object.keys(value).length > 0 };
}

export function adminMemoError(text) {
  return String(text ?? '').trim().length > ADMIN_GLOBAL_LIMITS.adminMemo ? `메모는 ${ADMIN_GLOBAL_LIMITS.adminMemo}자 이내로 적어 주세요.` : '';
}

// 거르기 — status: 'open'(진행 중) | 'all' | 오더 상태. q: 접수번호 · 이름 · 이메일 · 국가 · 인스타 · 상품 글자
export function filterOrders(orders, { status = 'open', q = '' } = {}) {
  const needle = String(q).trim().toLowerCase();
  return (orders || []).filter((o) => {
    if (status === 'open' ? !isOpenOrder(o) : status !== 'all' && o.status !== status) return false;
    if (!needle) return true;
    const hay = [o.id, o.name, o.email, o.country, o.instagram, ...(o.items || []).map((it) => it.product)];
    return hay.some((v) => String(v ?? '').toLowerCase().includes(needle));
  });
}

// 상품 줄의 바깥 링크 — http(s) 주소만(서버가 준 productUrl 이어도 다시 본다)
export const safeHttpUrl = (u) => (typeof u === 'string' && /^https?:\/\/[^\s]+$/i.test(u) ? u : null);
// 인스타그램 프로필 주소 — 아이디 모양일 때만
export const instagramUrl = (id) => (typeof id === 'string' && /^[A-Za-z0-9._]{1,30}$/.test(id) ? `https://www.instagram.com/${id}/` : null);
// 이메일 링크 — 이메일 모양일 때만(mailto 에 다른 것이 끼지 않게)
export const mailtoUrl = (email) => (typeof email === 'string' && /^[^\s@?&]+@[^\s@?&]+\.[^\s@?&]{2,}$/.test(email) ? `mailto:${email}` : null);

// 안내 줄 문장 — 접수번호와 줄 번호만. 이름 · 이메일 · 상품 글자 · 가격은 넣지 않는다(화면 낭독기 · 어깨 너머)
export const globalNotes = {
  lineStatus: (o, it, key) => `해외 신청 ${o.id} · ${it.lineNo}번 줄을 「${lineStatusLabel(key)}」${josaRo(lineStatusLabel(key))} 바꿨습니다.`,
  linkCopied: (o) => `해외 신청 ${o.id} — 고객 확인 링크를 복사했습니다.`,
  linkCopyFailed: (o) => `해외 신청 ${o.id} — 링크를 복사하지 못했습니다. 아래 주소를 길게 눌러 복사하세요.`,
  lineInvalid: (o, it) => `해외 신청 ${o.id} · ${it.lineNo}번 줄을 저장하지 않았습니다 — 칸 아래 안내를 확인해 주세요.`,
  lineSaved: (o, it) => `해외 신청 ${o.id} · ${it.lineNo}번 줄을 저장했습니다.`,
  lineNoChange: (o, it) => `해외 신청 ${o.id} · ${it.lineNo}번 줄은 바뀐 것이 없습니다.`,
  proof: (o, on) => `해외 신청 ${o.id} — 방문 증빙 ${on ? '확인함으로 표시했습니다' : '확인 표시를 지웠습니다'}.`,
  memoSaved: (o) => `해외 신청 ${o.id} — 운영자 메모를 저장했습니다.`,
  removed: (o) => `해외 신청 ${o.id} 을(를) 지웠습니다.`,
};
