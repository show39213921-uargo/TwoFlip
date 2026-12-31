// 해외 고객 신청서(global.html) 검증 — 순수 함수. 화면 문구는 영어다(해외 고객용 페이지).
// 실제 API 도 같은 규칙으로 다시 검증해야 한다 — 공개 페이지의 검증은 누구나 건너뛸 수 있다(docs/api-contract.md).
//
// KREAM 신청서(validate.js)와 다른 점: 상품은 주소든 이름이든 받는다 · 연락은 이메일(필수) + 인스타그램(선택) · 국가를 받는다.
// 신청 한 건(오더)에 상품을 여러 줄 담는다(12-31) — items[] 의 줄마다 상품 · 옵션 · 수량 · 희망가. 받는 방법 · 연락처는 오더에 하나.
// 사유도 줄마다 따로 준다: errors.items[i] = { product, option, quantity, budget }(문제없는 줄은 빈 객체), 줄 수 문제는 errors.itemCount.
// 배송지 주소는 받지 않는다 — 견적을 확인한 뒤에 따로 받는다(신청 단계에서는 개인정보를 덜 모은다).
// 한국에서 수령(pickup)이면 방문 일정(도착 · 출국 날짜)과 증빙 파일(항공권 · 예약 확인서)을 같이 받는다 —
// 사 둔 뒤에 찾으러 오지 않는 일을 줄이려는 것(12-30 재영 결정). 파일은 payload 에 넣지 않고 전송 때 따로 붙인다.

export const GLOBAL_LIMITS = { product: 500, option: 60, budget: 40, country: 56, name: 60, email: 120, instagram: 30, memo: 500, quantityMax: 10, itemsMax: 10 };
export const DELIVERY = ['ship', 'pickup'];
export const PROOF = { maxBytes: 5 * 1024 * 1024, types: ['application/pdf', 'image/jpeg', 'image/png'] };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s) => DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

// 방문 증빙 파일 — { name, size, type } 만 본다(브라우저 File 도 같은 모양). 문제가 없으면 ''
export function proofError(file) {
  if (!file || !file.name) return 'Please attach your flight ticket or booking for your trip to Korea.';
  if (!PROOF.types.includes(file.type)) return 'Please attach a PDF, JPG or PNG file.';
  if (!(file.size > 0)) return 'This file is empty. Please choose another file.';
  if (file.size > PROOF.maxBytes) return 'Please attach a file under 5 MB.';
  return '';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const INSTAGRAM_RE = /^[A-Za-z0-9._]{1,30}$/;

const str = (v) => (v == null ? '' : String(v)).trim();

// 상품 칸이 http(s) 주소면 정리해서 돌려준다(아니면 null — 상품 이름으로 본다)
export function productUrlOf(text) {
  const s = str(text);
  if (!/^https?:\/\//i.test(s) || /\s/.test(s)) return null;
  try {
    const u = new URL(s);
    return u.hostname.includes('.') ? u.href : null;
  } catch { return null; }
}

// 상품 한 줄 — { errors, item }. 사유가 하나라도 있으면 item 은 쓰지 않는다
export function validateGlobalItem(input) {
  const row = input && typeof input === 'object' ? input : {};
  const errors = {};
  const L = GLOBAL_LIMITS;

  const product = str(row.product);
  if (!product) errors.product = 'Please paste a product link or type the product name.';
  else if (product.length > L.product) errors.product = `Please keep this under ${L.product} characters.`;

  const option = str(row.option);
  if (!option) errors.option = 'Please enter the size or color. (e.g. M, 270, Black)';
  else if (option.length > L.option) errors.option = `Please keep this under ${L.option} characters.`;

  const qRaw = str(row.quantity);
  const quantity = /^\d{1,3}$/.test(qRaw) ? Number(qRaw) : NaN;
  if (!(quantity >= 1 && quantity <= L.quantityMax)) errors.quantity = `Please enter a quantity from 1 to ${L.quantityMax}.`;

  const budget = str(row.budget);
  if (budget.length > L.budget) errors.budget = `Please keep this under ${L.budget} characters.`;

  return { errors, item: { product, productUrl: productUrlOf(product), option, quantity, budget } };
}

export function validateGlobalRequest(input = {}, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const errors = {};
  const L = GLOBAL_LIMITS;

  // 봇 함정 — 사람 눈엔 안 보이는 칸이 채워졌으면 봇으로 본다.
  if (str(input.website)) return { ok: false, spam: true, errors: {}, payload: null };

  // 상품 줄 — 줄마다 검사하고, 사유는 줄 순서 그대로 돌려준다(화면이 그 줄 아래에 적는다)
  const rows = Array.isArray(input.items) ? input.items : [];
  const items = [];
  if (rows.length < 1) errors.itemCount = 'Please add at least one item.';
  else if (rows.length > L.itemsMax) errors.itemCount = `Please keep one request to ${L.itemsMax} items or fewer.`;
  else {
    const checked = rows.map(validateGlobalItem);
    if (checked.some((c) => Object.keys(c.errors).length)) errors.items = checked.map((c) => c.errors);
    for (const c of checked) items.push(c.item);
  }

  const delivery = str(input.delivery);
  if (!DELIVERY.includes(delivery)) errors.delivery = 'Please choose how you want to receive it.';

  // 한국에서 수령일 때만 — 방문 일정과 증빙 파일. 해외 배송이면 보내 온 값이 있어도 버린다
  let visitFrom = '';
  let visitTo = '';
  if (delivery === 'pickup') {
    visitFrom = str(input.visitFrom);
    visitTo = str(input.visitTo);
    if (!isDate(visitFrom)) errors.visitFrom = 'Please enter the date you arrive in Korea.';
    if (!isDate(visitTo)) errors.visitTo = 'Please enter the date you leave Korea.';
    else if (isDate(visitFrom) && visitTo < visitFrom) errors.visitTo = 'The leaving date is before the arrival date.';
    else if (visitTo < today) errors.visitTo = 'These dates have already passed.';
    const pe = proofError(input.proof);
    if (pe) errors.proof = pe;
  }

  const country = str(input.country);
  if (country.length < 2) errors.country = 'Please enter your country.';
  else if (country.length > L.country) errors.country = `Please keep this under ${L.country} characters.`;

  const name = str(input.name);
  if (!name) errors.name = 'Please enter your name.';
  else if (name.length > L.name) errors.name = `Please keep this under ${L.name} characters.`;

  const email = str(input.email);
  if (!EMAIL_RE.test(email) || email.length > L.email) errors.email = 'Please enter an email address we can reach you at.';

  const instagram = str(input.instagram).replace(/^@/, '');
  if (instagram && !INSTAGRAM_RE.test(instagram)) errors.instagram = 'Please enter your Instagram ID only. (letters, numbers, dots, underscores)';

  const memo = str(input.memo);
  if (memo.length > L.memo) errors.memo = `Please keep this under ${L.memo} characters.`;

  if (input.consent !== true) errors.consent = 'Please agree so we can process your request.';

  if (Object.keys(errors).length) return { ok: false, errors, payload: null };

  return {
    ok: true,
    errors,
    payload: { items, delivery, visitFrom, visitTo, country, name, email, instagram, memo, consent: true },
  };
}

// 전송 실패 문구 — api.js 의 문구는 한국어라 이 페이지에서는 종류(kind · status)로 영어 문장을 고른다
export function globalErrorMessage(error) {
  const e = error || {};
  if (e.kind === 'config') return 'Global requests are not open yet.';
  if (e.kind === 'network') return 'We could not reach the server. Please check your connection and try again.';
  if (e.kind === 'timeout') return 'The server is taking too long. Please try again in a moment.';
  if (e.kind === 'storage') return 'This browser could not save the test request.';
  if (e.kind === 'http' && e.status === 429) return 'Too many requests. Please try again in a few minutes.';
  if (e.kind === 'http' && e.status === 422) return 'Please check the form and try again.';
  return 'Your request was not received. Please try again in a moment.';
}
