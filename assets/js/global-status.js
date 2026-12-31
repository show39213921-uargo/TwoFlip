// 해외 신청 진행 상황(track.html · 3단계) — 확인 링크(?t=) 또는 접수번호 + 이메일로 열고, 「Available」 줄마다 살지 말지 답을 받는다.
// 화면 값은 global-status-view.js(순수), 여기는 DOM 만. 외부 문자열은 textContent 로만 넣는다.
// 확인 링크 토큰은 읽자마자 주소창에서 지우고(캡처 · 공유 · 기록으로 안 새게) 이 탭(sessionStorage)에만 둔다 — status.js 와 같은 방식.

import './error-report.js'; // 주소 쿼리는 원래 보내지 않는다
import { CONFIG } from './config.js';
import { createApiClient } from './api.js';
import { createLocalGlobalApi, GLOBAL_STORAGE_KEY } from './local-api.js';
import { createLocalStore, browserStorage } from './local-store.js';
import { globalStatusModel, lookupCheck, buildAnswers, ANSWER_LABEL, REPLY_SENT, REPLY_PICK, LATER } from './global-status-view.js';

const api = CONFIG.mode === 'demo'
  ? createLocalGlobalApi({ store: createLocalStore(browserStorage(), GLOBAL_STORAGE_KEY) })
  : createApiClient({ baseUrl: CONFIG.apiBaseUrl });
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {});
const TOKEN_KEY = 'twoflip.gstatus.t';

if (CONFIG.mode === 'demo') $('demo-banner').hidden = false;

let auth = null;       // { t } 또는 { id, email } — 답할 때 같은 걸로
let view = null;       // 서버가 준 칸
let picked = {};       // { 줄번호: 'buy' | 'pass' } — 아직 보내지 않은 답
let justSent = false;  // 방금 답을 보냈다(새로 그려도 한 줄이 남게)

function takeToken() {
  const url = new URL(location.href);
  const t = url.searchParams.get('t');
  if (t) {
    try { sessionStorage.setItem(TOKEN_KEY, t); } catch { /* 이번 화면만 */ }
    url.searchParams.delete('t');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    return t;
  }
  const nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || null;
  const again = Boolean(nav && (nav.type === 'reload' || nav.type === 'back_forward'));
  try {
    if (again) return sessionStorage.getItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
  } catch { /* 저장 불가 */ }
  return null;
}

const FIELD = { id: 'gs-id', email: 'gs-email' };

function showError(text) {
  const e = $('gs-error');
  e.textContent = text || '';
  e.hidden = !text;
  for (const id of Object.values(FIELD)) { $(id).removeAttribute('aria-invalid'); $(id).removeAttribute('aria-describedby'); }
}

// 조회 실패 — 오류 문장(role=alert)을 칸에 잇고 초점을 첫 문제 칸으로. 서버가 거절하면 어느 칸인지 말하지 않으니 두 칸 다
function lookupFailed(text, fields = ['id', 'email']) {
  showError(text);
  for (const k of fields) { $(FIELD[k]).setAttribute('aria-invalid', 'true'); $(FIELD[k]).setAttribute('aria-describedby', 'gs-error'); }
  $(FIELD[fields[0]]).focus();
}

// 서버 문구는 영어로 온다. 연결 실패 · 시간 초과(api.js 의 한국어 문구)는 한 가지로
const failText = (r) => (r.error && r.error.status && r.error.message ? r.error.message : LATER);

function render() {
  const m = globalStatusModel(view);
  $('gs-form').hidden = true;
  $('gs-lede').hidden = true;
  $('gs-title').textContent = 'Request ';
  $('gs-title').append(el('strong', 'mono', m.id));
  $('gs-meta').textContent = m.meta;
  $('gs-line').textContent = m.line;
  $('gs-line').hidden = !m.line;

  $('gs-items').replaceChildren(...m.items.map((it) => {
    const li = el('li', 'gs-item');
    const head = el('div', 'gs-item-head');
    const tag = el('span', 'gs-tag', it.label);
    tag.setAttribute('data-tone', it.tone);
    head.append(el('span', 'gs-item-title', it.title), tag);
    li.append(head, el('p', 'gs-item-detail', it.detail));
    if (it.price) li.append(el('p', 'gs-item-price', it.price));
    if (it.canAnswer) li.append(answerRow(it));
    return li;
  }));

  const ask = $('gs-ask');
  ask.hidden = m.askCount === 0;
  $('gs-ask-err').hidden = true;
  $('gs-sent').hidden = !justSent;
  $('gs-result').hidden = false;
}

// 줄마다 라디오 둘 — 한 번에 여러 줄을 답한다
function answerRow(it) {
  const set = el('fieldset', 'gs-answer');
  set.append(el('legend', 'sr-only', `Your answer for item ${it.lineNo}`));
  for (const kind of ['buy', 'pass']) {
    const label = el('label', 'gs-choice');
    const input = el('input');
    input.type = 'radio';
    input.name = `gs-answer-${it.lineNo}`;
    input.value = kind;
    input.checked = picked[it.lineNo] === kind;
    input.addEventListener('change', () => { picked[it.lineNo] = kind; $('gs-ask-err').hidden = true; });
    label.append(input, el('span', null, ANSWER_LABEL[kind]));
    set.append(label);
  }
  return set;
}

$('gs-send').addEventListener('click', async () => {
  const answers = buildAnswers(view, picked);
  const err = $('gs-ask-err');
  if (!answers.length) { err.textContent = REPLY_PICK; err.hidden = false; return; }
  const btn = $('gs-send');
  btn.disabled = true;
  const r = await api.globalStatusReply(auth, answers);
  btn.disabled = false;
  if (!r.ok) { err.textContent = failText(r); err.hidden = false; return; }
  view = r.data;
  picked = {};
  justSent = true;
  render();
  $('gs-sent').focus();
});

async function openWith(nextAuth, fetcher) {
  const r = await fetcher();
  if (!r.ok) return r;
  auth = nextAuth;
  view = r.data;
  picked = {};
  justSent = false;
  render();
  return r;
}

$('gs-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('gs-id').value.trim().toLowerCase();
  const email = $('gs-email').value.trim();
  const bad = lookupCheck(id, email); // 화면 검사로 걸리면 서버에 보내지 않는다(조회 횟수 · 잠금에 안 들어감)
  if (bad) { lookupFailed(bad.message, bad.fields); return; }
  const btn = $('gs-submit');
  btn.disabled = true;
  showError('');
  const r = await openWith({ id, email }, () => api.globalStatusLookup(id, email));
  btn.disabled = false;
  if (!r.ok) { lookupFailed(failText(r)); return; }
  const title = $('gs-title');
  title.focus({ preventScroll: true });
  title.scrollIntoView({ block: 'start' });
});

const t = takeToken();
if (t) {
  openWith({ t }, () => api.globalStatus(t)).then((r) => {
    if (r.ok) return;
    try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* 없음 */ }
    showError(failText(r)); // 링크가 틀렸거나 기한이 지났으면 직접 조회로
  });
}
