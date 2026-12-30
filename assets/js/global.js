// 해외 고객 신청 페이지(global.html) — 상품 주소나 이름 · 옵션 · 수량 · 국가 · 연락처를 받아 신청 한 건을 남긴다.
// 검증은 global-validate.js(순수), 여기는 DOM 만. 외부 문자열은 textContent 로만 넣는다.
//
// 여는 조건(config.js CONFIG.globalOpen): 테스트 모드(?demo=1)이거나, 백엔드에 /global/applications 가 올라가 GLOBAL_OPEN 을 켠 뒤.
// 닫혀 있으면 신청서 대신 「Opening soon」 안내만 보인다 — 받을 서버가 없는데 접수됐다고 보이지 않게.

import './error-report.js';
import { CONFIG } from './config.js';
import { createApiClient } from './api.js';
import { createLocalGlobalApi, GLOBAL_STORAGE_KEY } from './local-api.js';
import { createLocalStore, browserStorage } from './local-store.js';
import { validateGlobalRequest, globalErrorMessage } from './global-validate.js';

const $ = (id) => document.getElementById(id);
const form = $('global-form');
const FIELDS = ['product', 'option', 'quantity', 'budget', 'delivery', 'visitFrom', 'visitTo', 'proof', 'country', 'name', 'email', 'instagram', 'memo'];

// 한국에서 수령일 때만 방문 일정 · 증빙 칸을 연다(reset 뒤에는 값이 돌아온 다음에 맞춘다)
function syncPickup() {
  $('g-pickup').hidden = form.elements.delivery.value !== 'pickup';
}
form.elements.delivery.addEventListener('change', syncPickup);
form.addEventListener('reset', () => setTimeout(syncPickup));
syncPickup();

const api = CONFIG.mode === 'demo'
  ? createLocalGlobalApi({ store: createLocalStore(browserStorage(), GLOBAL_STORAGE_KEY) })
  : createApiClient({ baseUrl: CONFIG.apiBaseUrl });

if (CONFIG.mode === 'demo') $('demo-banner').hidden = false;

if (!CONFIG.globalOpen) {
  form.hidden = true;
  $('global-closed').hidden = false;
}

function setStatus(kind, text) {
  const s = $('global-status');
  s.textContent = text || '';
  s.dataset.kind = kind || '';
  s.hidden = !text;
}

function showErrors(errors) {
  let first = null;
  for (const name of [...FIELDS, 'consent']) {
    const msg = errors[name] || '';
    const p = form.querySelector(`[data-error-for="${name}"]`);
    if (p) p.textContent = msg;
    const input = form.elements[name];
    if (!input || name === 'consent') { if (msg && !first) first = form.elements.consent; continue; }
    if (msg) { input.setAttribute('aria-invalid', 'true'); if (!first) first = input; } else input.removeAttribute('aria-invalid');
  }
  if (first) first.focus();
}

function readForm() {
  const v = {};
  for (const name of FIELDS) v[name] = form.elements[name].value;
  v.proof = form.elements.proof.files[0] || null; // 파일 칸의 value 는 가짜 경로라 File 로 바꾼다
  v.website = form.elements.website.value;
  v.consent = form.elements.consent.checked;
  return v;
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  setStatus('', '');
  const r = validateGlobalRequest(readForm());
  if (r.spam) return;
  showErrors(r.errors);
  if (!r.ok) return;

  const btn = $('global-submit');
  btn.disabled = true;
  setStatus('info', 'Sending…');
  const res = await api.submitGlobalApplication(r.payload, r.payload.delivery === 'pickup' ? form.elements.proof.files[0] : undefined);
  btn.disabled = false;

  if (!res.ok) {
    // 서버가 칸별 사유를 주면 칸 아래에(영어 문구는 백엔드가 준다), 없으면 종류별 한 문장
    if (res.error && res.error.fields) showErrors(res.error.fields);
    setStatus('error', globalErrorMessage(res.error));
    return;
  }

  setStatus('', '');
  form.hidden = true;
  $('global-done-id').textContent = res.data.id;
  const done = $('global-done');
  done.hidden = false;
  done.focus();
});

$('global-again').addEventListener('click', () => {
  form.reset();
  showErrors({});
  $('global-done').hidden = true;
  form.hidden = false;
  form.elements.product.focus();
});
