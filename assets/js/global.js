// 해외 고객 신청 페이지(global.html) — 상품 주소나 이름 · 옵션 · 수량 · 국가 · 연락처를 받아 신청 한 건을 남긴다.
// 신청 한 건에 상품을 여러 줄 담는다(12-31) — 줄은 <template id="g-item-tpl"> 로 만들고, 줄 안의 칸은 그 줄에서만 찾는다
// (같은 name 이 여러 개라 form.elements.product 는 줄 수에 따라 모양이 달라진다).
// 검증은 global-validate.js(순수), 여기는 DOM 만. 외부 문자열은 textContent 로만 넣는다.
//
// 여는 조건(config.js CONFIG.globalOpen): 테스트 모드(?demo=1)이거나, 백엔드에 /global/applications 가 올라가 GLOBAL_OPEN 을 켠 뒤.
// 닫혀 있으면 신청서 대신 「Opening soon」 안내만 보인다 — 받을 서버가 없는데 접수됐다고 보이지 않게.

import './error-report.js';
import { CONFIG } from './config.js';
import { createApiClient } from './api.js';
import { createLocalGlobalApi, GLOBAL_STORAGE_KEY } from './local-api.js';
import { createLocalStore, browserStorage } from './local-store.js';
import { validateGlobalRequest, globalErrorMessage, GLOBAL_LIMITS } from './global-validate.js';

const $ = (id) => document.getElementById(id);
const form = $('global-form');
const ITEM_FIELDS = ['product', 'option', 'quantity', 'budget'];
const FIELDS = ['delivery', 'visitFrom', 'visitTo', 'proof', 'country', 'name', 'email', 'instagram', 'memo'];

// ── 상품 줄 ──
const itemsBox = $('g-items');
const itemTpl = $('g-item-tpl');
const addBtn = $('g-add');
let itemSeq = 0; // 칸 id 를 겹치지 않게 — 줄을 지워도 번호를 다시 쓰지 않는다

const itemRows = () => [...itemsBox.querySelectorAll('.g-item')];
const itemInput = (row, name) => row.querySelector(`[name="${name}"]`);

// 줄 번호(Item 1 · 2 …) · 지우기 버튼(한 줄뿐이면 숨김) · 추가 버튼(가득 차면 끔)을 줄 수에 맞춘다
function syncItems() {
  const rows = itemRows();
  rows.forEach((row, i) => {
    row.querySelector('.g-item-title').textContent = `Item ${i + 1}`;
    const rm = row.querySelector('.g-item-remove');
    rm.hidden = rows.length < 2;
    rm.setAttribute('aria-label', `Remove item ${i + 1}`);
  });
  addBtn.disabled = rows.length >= GLOBAL_LIMITS.itemsMax;
}

function addItem() {
  itemSeq += 1;
  const row = itemTpl.content.firstElementChild.cloneNode(true);
  const title = row.querySelector('.g-item-title');
  title.id = `g-item-${itemSeq}-title`;
  row.setAttribute('aria-labelledby', title.id);
  for (const field of row.querySelectorAll('.field')) {
    const input = field.querySelector('input');
    input.id = `g-item-${itemSeq}-${input.name}`;
    field.querySelector('label').htmlFor = input.id;
  }
  itemsBox.append(row);
  syncItems();
  return row;
}

addBtn.addEventListener('click', () => {
  if (itemRows().length >= GLOBAL_LIMITS.itemsMax) return;
  itemInput(addItem(), 'product').focus();
});

itemsBox.addEventListener('click', (ev) => {
  const rm = ev.target.closest('.g-item-remove');
  if (!rm) return;
  const rows = itemRows();
  if (rows.length < 2) return;
  const i = rows.indexOf(rm.closest('.g-item'));
  rows[i].remove();
  syncItems();
  form.querySelector('[data-error-for="itemCount"]').textContent = '';
  // 지운 자리의 다음 줄(없으면 앞 줄)로 초점을 옮긴다 — 초점이 사라지지 않게
  const left = itemRows();
  itemInput(left[Math.min(i, left.length - 1)], 'product').focus();
});

// 처음 상태 — 줄 하나
function resetItems() {
  itemsBox.replaceChildren();
  addItem();
}
resetItems();

// 한국에서 수령일 때만 방문 일정 · 증빙 칸을 연다(reset 뒤에는 값이 돌아온 다음에 맞춘다)
function syncPickup() {
  $('g-pickup').hidden = form.elements.delivery.value !== 'pickup';
}
form.elements.delivery.addEventListener('change', syncPickup);
form.addEventListener('reset', () => { resetItems(); setTimeout(syncPickup); });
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
  // 상품 줄 — 사유는 줄 순서대로 온다(errors.items[i]). 줄 수 문제는 추가 버튼 아래에
  const perItem = Array.isArray(errors.items) ? errors.items : [];
  itemRows().forEach((row, i) => {
    const e = (perItem[i] && typeof perItem[i] === 'object') ? perItem[i] : {};
    for (const name of ITEM_FIELDS) {
      const msg = typeof e[name] === 'string' ? e[name] : '';
      row.querySelector(`[data-error-for="${name}"]`).textContent = msg;
      const input = itemInput(row, name);
      if (msg) { input.setAttribute('aria-invalid', 'true'); if (!first) first = input; } else input.removeAttribute('aria-invalid');
    }
  });
  const countMsg = typeof errors.itemCount === 'string' ? errors.itemCount : '';
  form.querySelector('[data-error-for="itemCount"]').textContent = countMsg;
  if (countMsg && !first) first = addBtn.disabled ? itemInput(itemRows()[0], 'product') : addBtn;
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
  v.items = itemRows().map((row) => Object.fromEntries(ITEM_FIELDS.map((name) => [name, itemInput(row, name).value])));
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
  const n = r.payload.items.length;
  $('global-done-count').textContent = n === 1 ? '1 item in this request.' : `${n} items in this request.`;
  const done = $('global-done');
  done.hidden = false;
  done.focus();
});

$('global-again').addEventListener('click', () => {
  form.reset();
  showErrors({});
  $('global-done').hidden = true;
  form.hidden = false;
  itemInput(itemRows()[0], 'product').focus();
});
