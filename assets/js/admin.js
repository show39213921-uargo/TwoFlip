// 관리자(임시) — 데이터 출처 세 가지:
//   서버       : 백엔드 DB(twoflip_backend 관리자 API). 아이디·비밀번호로 로그인(세션 키) — 3명이 같은 데이터를 본다
//   이 브라우저: 테스트 모드(?demo=1) 신청 · 샘플 — 이 브라우저에만
//   JSON 파일  : 직접 연 파일(예전 서버 JSON 저장분 등) — 바꾸면 「JSON 내보내기」로 저장
// 모든 변경은 ops 를 거친다 — 브라우저·파일은 그 자리에서, 서버는 API 로 보내고 돌아온 신청으로 바꿔 끼운다.
// 계산·표시 값은 순수 모듈(admin-view · brands · sourcing · stock)에서 오고, 여기는 DOM 만 다룬다.
// 신청자·KREAM·판매처 문자열은 전부 textContent 로 넣는다(HTML 로 해석하지 않는다).

import './error-report.js'; // 오류 알림(18차 C)
import { CONFIG } from './config.js';
import { createAdminClient, looksLikeKey, loginAdmin } from './admin-api.js';
import { createLocalStore, browserStorage } from './local-store.js';
import {
  STATUSES, statusLabel, maskPhone, formatPhone, formatKst, summarize, filterRecords, sortNewest,
  sizeQuoteFor, kreamPriceFor, toCsv, normalizeImported, shiftSampleTimes, sortRecords, waitText, waitIsLong,
  parseReplyHours, replyWaitText, replyWaitIsLong, replyChip, replyKeys,
} from './admin-view.js';
import { brandLinks, findPrefill } from './brands.js';
import { CANDIDATE_TYPES, CURRENCIES, checkRate, compareToKream, parseRates, toKrw } from './sourcing.js';
import { STOCK_STATES, STOCK_PILLS, DEFAULT_STALE_HOURS, METHOD_LABELS, validateCheck, stockSummary, matchesStockFilter, parseStaleHours } from './stock.js';
import { formatWon } from './preview-view.js';
import { createItemsView } from './admin-items.js';
import { createGlobalView } from './admin-global.js';
import { CASE_RESULTS, caseChoices } from './cases-view.js';
import { contactDraft, notFoundDraft, defaultContactKind, smsHref } from './contact-message.js';
import { planPrefill, notes, isQa, contactNextStatus, contactConfirm } from './admin-rules.js';

const store = createLocalStore(browserStorage());
const SETTINGS_KEY = 'twoflip.admin.settings.v1';
const KEY_STORAGE = 'twoflip.admin.key';
const REPLIES_SEEN_KEY = 'twoflip.admin.replies.seen'; // 4단계 B-4 — 지난번 불러올 때 본 고객 답(「새 답 n건」)
const $ = (id) => document.getElementById(id);

const state = {
  source: 'browser',
  file: null, // { name, records, dirty }
  server: { key: '', member: null, members: [], records: [], loading: false, loaded: false },
  filter: { status: '', q: '', stock: '', sort: 'oldest' }, // sort: oldest(오래 기다린 순, 기본) | newest — 3단계 B3
  msg: null, // 방금 한 동작의 결과 한 줄 { kind, text }
  open: new Set(),
  reveal: new Set(),
  history: new Map(), // 신청 id → 서버에서 받은 상태 이력
  checkForm: new Map(), // 신청 id → 05 재고 기록 칸의 직전 종류·통화·사이즈
  moreOpen: new Set(), // 좁은 화면 05 「더 적기」를 펼쳐 둔 신청 id(다시 그려도 펼친 채로)
  caseErr: new Map(), // 신청 id → 사례 공개를 서버가 거절한 이유(스위치 아래 한 줄)
  view: 'apps', // 신청 | items(확보 상품) | global(해외 신청)
  jumpToRecord: null, // 접힌 카드의 「재고 기록」 — 다음 그리기 때 그 카드 05 기록 칸으로
  localSettings: loadSettings(),
  settings: null,
};
state.settings = state.localSettings;

// 좁은 화면(휴대폰) — 05 재고 기록 칸을 한 손 기록 모양으로(2단계 2-3). 폭이 기준을 넘나들면 다시 그린다(render 는 아래에서 정의)
const narrowMq = window.matchMedia('(max-width: 560px)');
narrowMq.addEventListener('change', () => render());

// 3단계 B1 — 찾아보기 링크를 누르면 그 신청의 05 기록 칸에 종류 · 판매처 · 통화를 미리 채운다.
// 칸은 그릴 때마다 새로 만들어지므로 신청 id 로 지금 칸을 찾고, 다시 그려져도 채운 값이 남게 기다리는 값도 둔다(기록하면 지운다)
const stockForms = new Map(); // 신청 id → { f, hint }
const pendingPrefill = new Map(); // 신청 id → findPrefill() 값 + label
let prefilling = false; // 미리 채우는 동안 보낸 change 는 운영자 선택이 아니다(13차 QA B-1)
function applyPrefill(id) {
  const s = stockForms.get(id);
  const p = pendingPrefill.get(id);
  if (!s || !p) return;
  const { type, name, currency } = s.f;
  // 규칙(미리 채운 값 표시 data-autofill · 고친 판매처 · 고른 통화 유지 · 국내 KRW)은 admin-rules.js planPrefill — 테스트로 고정
  const plan = planPrefill({ name: name.value, nameAuto: name.dataset.autofill, currency: currency.value, currencyAuto: currency.dataset.autofill, manual: Boolean(currency.dataset.manual) }, p);
  const mark = (el, key, v) => { if (v) el.dataset[key] = v; else delete el.dataset[key]; };
  type.value = plan.type;
  name.value = plan.name;
  mark(name, 'autofill', plan.nameAuto);
  currency.value = plan.currency;
  mark(currency, 'autofill', plan.currencyAuto);
  mark(currency, 'manual', plan.manual ? '1' : '');
  type.dispatchEvent(new Event('change')); // 「더 적기」 요약 갱신(국내 KRW 는 이미 맞춤)
  prefilling = true;
  try { currency.dispatchEvent(new Event('change')); } finally { prefilling = false; }
  s.hint.textContent = plan.hint;
  s.hint.hidden = false;
}

// ── 작은 도구 ─────────────────────────────────────────
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const httpUrl = (u) => (typeof u === 'string' && /^https?:\/\/[^\s]+$/i.test(u) ? u : null);
const kreamUrl = (u) => (typeof u === 'string' && /^https:\/\/kream\.co\.kr\/products\/\d+$/.test(u) ? u : null);
const ext = (url, ...kids) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, ...kids);
const newId = () => Math.random().toString(36).slice(2, 10);
const nowIso = () => new Date().toISOString();
const isServer = () => state.source === 'server';

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    const hours = Number(s.staleHours);
    const reply = parseReplyHours(s.replyHours);
    return {
      area: typeof s.area === 'string' ? s.area : '',
      rates: parseRates(s.rates || {}),
      staleHours: Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_STALE_HOURS,
      replyHours: reply.ok ? reply.value : null,
    };
  } catch { return { area: '', rates: {}, staleHours: DEFAULT_STALE_HOURS, replyHours: null }; }
}
const stockOpts = () => ({ rates: state.settings.rates, now: Date.now(), staleHours: state.settings.staleHours });

// 확인 시각 → 「3시간 전」
function ago(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '시각 없음';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 60) return `${m}분 전`;
  if (m < 48 * 60) return `${Math.round(m / 60)}시간 전`;
  return `${Math.round(m / 1440)}일 전`;
}

function note(kind, text) {
  const el = $('src-note');
  el.dataset.kind = kind || '';
  el.textContent = text || '';
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const stamp = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace(/[-:T]/g, '');

// ── 접속 키 보관 — 기본은 이 탭(sessionStorage), 「이 기기에서 기억」이면 localStorage ──
function readKey() {
  try { return sessionStorage.getItem(KEY_STORAGE) || localStorage.getItem(KEY_STORAGE) || ''; } catch { return ''; }
}
function writeKey(key, remember) {
  try {
    sessionStorage.setItem(KEY_STORAGE, key);
    if (remember) localStorage.setItem(KEY_STORAGE, key); else localStorage.removeItem(KEY_STORAGE);
  } catch { /* 저장 못 하면 이번 화면에서만 */ }
}
function forgetKey() {
  try { sessionStorage.removeItem(KEY_STORAGE); localStorage.removeItem(KEY_STORAGE); } catch { /* 없음 */ }
}
const adminApi = () => createAdminClient({ baseUrl: CONFIG.apiBaseUrl, key: state.server.key });

// ── 데이터 출처 ───────────────────────────────────────
function records() {
  if (state.source === 'server') return state.server.records;
  return state.source === 'browser' ? store.list() : (state.file ? state.file.records : []);
}

// 브라우저·파일 출처의 변경 — done = 안내 줄에 남길 결과 한 줄(15차 QA B-1)
function saveLocal(id, patch, done) {
  try {
    if (state.source === 'browser') store.update(id, patch);
    else if (state.file) {
      state.file.records = state.file.records.map((r) => (r.id === id ? { ...r, ...patch } : r));
      state.file.dirty = true;
    }
    if (done) flash('', done); else state.msg = null;
  } catch (e) { flash('error', e.message); }
  render();
}

function serverFail(res) {
  if (res.error.kind === 'auth') {
    logout(false);
    showGate('로그인이 만료됐거나 막힌 계정입니다. 다시 로그인해 주세요.');
    return;
  } else {
    const fields = res.error.fields ? Object.values(res.error.fields).join(' ') : '';
    flash('error', `서버에 저장하지 못했습니다: ${fields || res.error.message}`);
  }
  render();
}

function replaceServerRecord(app) {
  if (!app) return;
  state.server.records = state.server.records.map((r) => (r.id === app.id ? app : r));
  state.history.delete(app.id); // 이력은 다음에 열 때 다시 받는다
}

// 같은 동작을 출처에 맞게 — local: 바꿀 칸 / remote: 서버 호출 / done: 성공하면 안내 줄(#src-note)에 남길 결과(15차 QA B-1)
async function apply(r, local, remote, done) {
  if (!isServer()) { saveLocal(r.id, local(), done); return; }
  const res = await remote(adminApi());
  if (!res.ok) { serverFail(res); return; }
  replaceServerRecord(res.data.application);
  if (r.itemId) itemsView.refresh(); // 확보 상품 카드의 요청 상태·건수도 새로(5차 QA B-2)
  if (done) flash('', done); else state.msg = null;
  render();
}

const cands = (r) => (Array.isArray(r.sourcing) ? r.sourcing : []);
const checkOf = (r, checkId) => cands(r).find((c) => c.id === checkId) || {};
// 결과 문장은 admin-rules.js notes — 고객 이름 · 번호 · 매입가 · 메모가 들어가지 않는 것을 테스트로 고정
const ops = {
  setStatus: (r, status) => apply(r, () => ({ status }), (api) => api.patchApplication(r.id, { status }), notes.status(r, status)),
  setManual: (r, manual) => apply(r, () => ({ manual }), (api) => api.patchApplication(r.id, { manual }), notes.brand(r)),
  setAssignee: (r, assigneeId) => apply(r, () => ({ assigneeId }), (api) => api.patchApplication(r.id, { assigneeId }), notes.assignee(r)),
  addCheck: (r, v) => apply(r,
    () => ({ sourcing: [...cands(r), { id: newId(), ...v, at: nowIso() }] }),
    (api) => api.addCheck(r.id, { type: v.type, name: v.name, size: v.size, stock: v.stock, price: v.price ?? '', currency: v.currency, url: v.url, note: v.note }),
    notes.checkAdded(v)),
  // patch = { stock } 이면 재고 상태 변경, {} 이면 「지금 다시 확인함」 — 둘 다 확인 시각 갱신
  updateCheck: (r, checkId, patch) => apply(r,
    () => ({ sourcing: cands(r).map((c) => (c.id === checkId ? { ...c, ...patch, at: nowIso(), method: 'manual' } : c)) }),
    (api) => (patch.stock ? api.patchCheck(checkId, { stock: patch.stock }) : api.touchCheck(checkId)),
    patch.stock ? notes.checkStock(checkOf(r, checkId), patch.stock) : notes.checkTouched(checkOf(r, checkId))),
  removeCheck: (r, checkId) => apply(r, () => ({ sourcing: cands(r).filter((c) => c.id !== checkId) }), (api) => api.deleteCheck(checkId),
    notes.checkRemoved(checkOf(r, checkId))),
  // 「연락 보냄」(4단계 B-3) — 문구 복사 · 문자로 열기를 누르면 기록. 접수 · 탐색 중 · 확보면 상태를 바꿀지 묻는다
  // (찾았어요 → 연락 완료, 못 찾았어요 → NOT_FOUND_STATUS — 22차 QA U-3). 「취소」를 누르면 연락 보냄만 남는다
  async recordContact(r, kind) {
    if (isServer()) {
      const res = await adminApi().recordContact(r.id, kind);
      if (!res.ok) { serverFail(res); return; }
      replaceServerRecord(res.data.application);
      flash('', notes.contactSent(r));
      render();
    } else saveLocal(r.id, { contact: { kind, at: nowIso() } }, notes.contactSent(r));
    const next = contactNextStatus(kind, r.status);
    if (next && confirm(contactConfirm(next))) {
      await apply(r, () => ({ status: next }), (api) => api.patchApplication(r.id, { status: next }), notes.contactSent(r, next));
    }
  },
  // 최근 진행 사례(개편 A-3) — 서버에서만. result 가 비면 끄기
  // 10차 QA U-1 — 거절 이유를 맨 위 알림만이 아니라 스위치 바로 아래에도 남긴다(다시 그려도 보이게 state 에)
  async setCase(r, result) {
    const res = await (result ? adminApi().setCase(r.id, result) : adminApi().deleteCase(r.id));
    if (!res.ok) {
      if (res.error.kind !== 'auth') state.caseErr.set(r.id, { text: res.error.fields ? Object.values(res.error.fields).join(' ') : res.error.message, noProduct: Boolean(res.error.fields && res.error.fields.result) });
      serverFail(res);
      return;
    }
    state.caseErr.delete(r.id);
    replaceServerRecord(res.data.application);
    flash('', result ? notes.caseOn(r) : notes.caseOff(r));
    render();
  },
  async removeApp(r) {
    if (!confirm(`접수번호 ${r.id} 신청을 지울까요?` + (isServer() ? ' 서버 DB 에서 지워지고 되돌릴 수 없습니다.' : ''))) return;
    if (isServer()) {
      const res = await adminApi().deleteApplication(r.id);
      if (!res.ok) { serverFail(res); return; }
      state.server.records = state.server.records.filter((x) => x.id !== r.id);
      if (r.itemId) itemsView.refresh(); // 요청을 지우면 그 상품의 삭제 버튼이 바로 풀리게(5차 QA B-2)
      flash('', notes.appRemoved(r));
      render();
      return;
    }
    try {
      if (state.source === 'browser') store.remove(r.id);
      else if (state.file) {
        state.file.records = state.file.records.filter((x) => x.id !== r.id);
        state.file.dirty = true;
      }
    } catch (e) { flash('error', e.message); }
    render();
  },
};

// ── 로그인 화면 — 로그인 전에는 관리자 화면 전체를 감춘다 ──
// (페이지 코드는 공개 정적 파일이라 감추는 건 화면이고, 데이터는 서버가 로그인 없이는 주지 않는 것으로 지킨다)
function gateMsg(text, kind = 'error') {
  const el = $('gate-msg');
  el.textContent = text || '';
  el.dataset.kind = kind;
}

function showGate(text = '', kind = 'error') {
  $('gate').hidden = false;
  $('admin-app').hidden = true;
  $('server-session').hidden = true;
  gateMsg(text, kind);
  setTimeout(() => ($('gate-id').value ? $('gate-pw') : $('gate-id')).focus(), 0);
}

function showApp() {
  gateMsg(''); // 「로그인 상태를 확인하는 중…」이 숨은 알림 칸에 남지 않게(13차 QA 정리 1)
  $('gate').hidden = true;
  $('admin-app').hidden = false;
  $('server-session').hidden = false;
  $('server-who').textContent = `${state.server.member.name} 님`;
  $('server-logout').title = `${state.server.member.name} 님 로그아웃`; // 좁은 화면에선 이름을 숨긴다
}

// 아이디·비밀번호 → 세션 키 → 그 키로 시작
async function loginWithPassword(loginId, password, remember) {
  const r = await loginAdmin({ baseUrl: CONFIG.apiBaseUrl, loginId, password, remember });
  if (!r.ok) {
    gateMsg(r.error.status === 401 || r.error.status === 429 || r.error.kind === 'input' ? r.error.message : `서버에 연결하지 못했습니다: ${r.error.message}`);
    return false;
  }
  return useSession(r.data.token, remember, r.data.member);
}

// 세션 키(방금 받았거나 기억해 둔 것)로 시작 — 만료됐으면 로그인 화면으로
async function useSession(key, remember, member = null) {
  state.server.key = key.trim();
  if (!member) {
    const me = await adminApi().me();
    if (!me.ok) {
      state.server.key = '';
      forgetKey();
      showGate(me.error.kind === 'auth' ? '로그인이 만료됐습니다. 다시 로그인해 주세요.' : `서버에 연결하지 못했습니다: ${me.error.message}`);
      return false;
    }
    member = me.data.member;
  }
  state.server.member = member;
  writeKey(state.server.key, remember);
  state.source = 'server';
  useSettings();
  showApp();
  await loadServer();
  return true;
}

async function loadServer() {
  state.server.loading = true;
  render();
  const [list, settings] = await Promise.all([adminApi().list(), adminApi().getSettings()]);
  state.server.loading = false;
  if (!list.ok) { serverFail(list); return; }
  state.server.records = list.data.applications || [];
  state.server.members = list.data.members || [];
  state.server.loaded = true;
  itemsView.preload(); // 탭을 열기 전에도 확보 상품 건수·이름이 보이게(3차 QA B-4)
  globalView.refresh(); // 해외 신청 건수 — 새로고침을 누를 때마다 다시 읽는다
  if (settings.ok) {
    const s = settings.data.settings;
    state.server.settings = { area: s.area || '', rates: parseRates(s.fxRates || {}), staleHours: Number(s.staleHours) || DEFAULT_STALE_HOURS, replyHours: Number(s.replyHours) || null };
  }
  if (isServer()) useSettings();
  const fresh = freshReplies(state.server.records);
  flash('', `서버에서 신청 ${state.server.records.length}건을 불러왔습니다(최신 500건까지).` + (fresh ? ` ${notes.newReplies(fresh)}` : ''));
  loadErrors(); // 오류 건수(18차 C) — 기다리지 않는다
  render();
}

// 「새 답 n건」(4단계 B-4) — 지난번 불러올 때 없던 고객 답(답을 바꾸면 새 답). 본 목록은 이 브라우저에만
function freshReplies(list) {
  const keys = replyKeys(list);
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem(REPLIES_SEEN_KEY) || '[]'); } catch { /* 처음처럼 */ }
  const before = new Set(Array.isArray(seen) ? seen : []);
  try { localStorage.setItem(REPLIES_SEEN_KEY, JSON.stringify(keys)); } catch { /* 이번 화면만 */ }
  return keys.filter((k) => !before.has(k)).length;
}

// ── 오류 알림(18차 C) — 머리에 최근 24시간 건수만(0이면 숨김), 누르면 최근 20건 ──
// 19차 U-3 — [QA] 오류(QA 가 일부러 낸 것)는 건수에서 빼고 목록 아래쪽에 회색 「QA」로. 진짜 오류가 0이고 [QA] 만 있으면
// 줄을 회색 「QA 기록 n건」으로 남겨 「[QA] 기록 지우기」에 닿을 수 있게 한다(옛 서버라 qaCount 가 없으면 예전처럼)
let errQa = 0;
async function loadErrors() {
  const btn = $('err-line');
  const r = state.server.key ? await adminApi().errors() : null; // 404 · 네트워크 오류면 r.ok=false → 줄을 숨기고 끝(배포 순서가 어긋나도 화면은 그대로)
  const d = r && r.ok && r.data ? r.data : {};
  const all = Array.isArray(d.recent) ? d.recent : [];
  const recent = all.filter((e) => !isQa(e.message));
  const qa = [...(Array.isArray(d.qa) ? d.qa : []), ...all.filter((e) => isQa(e.message))];
  const n = Number(d.count) || 0;
  errQa = Number(d.qaCount) || 0;
  btn.hidden = n === 0 && errQa === 0;
  btn.classList.toggle('is-qa', n === 0);
  btn.textContent = n ? `오류 ${n}건 · 24시간` : `QA 기록 ${errQa}건`;
  btn.title = n ? '최근 24시간 화면 · 서버 오류 — 누르면 최근 20건' : 'QA 가 일부러 낸 오류만 있습니다 — 누르면 목록 · 지우기';
  const row = (e, qaRow) => h('li', { class: qaRow ? 'is-qa' : null },
    h('div', { class: 'err-head' }, qaRow ? h('span', { class: 'tag qa-chip', text: 'QA' }) : null, qaRow ? ' ' : null,
      h('strong', { text: e.source === 'back' ? '서버' : '화면' }), ` ${formatKst(e.at)} · ${e.path || '/'}`),
    h('p', { class: 'err-msg', text: e.message || '' }),
    h('p', { class: 'sub', text: [e.location, e.release ? `배포 ${e.release}` : ''].filter(Boolean).join(' · ') }));
  $('err-list').replaceChildren(...recent.map((e) => row(e, false)), ...qa.map((e) => row(e, true)));
  $('err-qa-row').hidden = errQa === 0;
  if (btn.hidden) { $('err-panel').hidden = true; btn.setAttribute('aria-expanded', 'false'); }
}

async function clearQaErrors() {
  if (!confirm(`메시지에 [QA] 가 든 오류 기록 ${errQa}건을 지웁니다.`)) return; // 20차 U-2 — 목록 위 설명과 같은 기준(포함)
  const r = await adminApi().deleteQaErrors();
  if (!r.ok) { if (r.error.kind === 'auth') { serverFail(r); return; } flash('error', `지우지 못했습니다: ${r.error.message}`); renderToolbar(); return; }
  flash('', notes.qaErrorsCleared(Number(r.data.deleted) || 0));
  renderToolbar();
  loadErrors();
}

function logout(clearMsg = true) {
  if (clearMsg && state.server.key) adminApi().logout(); // 서버 세션도 끊는다(결과는 기다리지 않음)
  forgetKey();
  state.server = { key: '', member: null, members: [], records: [], loading: false, loaded: false };
  state.history.clear();
  state.open.clear();
  state.reveal.clear();
  state.checkForm.clear();
  state.msg = null;
  $('err-line').hidden = true;
  $('err-panel').hidden = true;
  useSettings();
  itemsView.reset();
  globalView.reset();
  render(); // 감춘 화면에도 신청자 정보가 남지 않게 비운다
  showGate(clearMsg ? '로그아웃했습니다.' : '', 'info');
}

// 출처에 맞는 설정 — 서버면 3명이 같이 쓰는 공용 설정, 아니면 이 브라우저 설정
function useSettings() {
  state.settings = isServer() && state.server.settings ? state.server.settings : state.localSettings;
  fillSettingsInputs();
}

// 설정 칸 옆 한 줄 — 저장되면 잠깐 「저장됨」, 거절·실패는 고칠 때까지
function fieldMsg(el, kind, text) {
  clearTimeout(el._timer);
  el.dataset.kind = kind;
  el.textContent = text;
  if (kind === 'ok') el._timer = setTimeout(() => { el.textContent = ''; }, 2500);
}

async function persistSettings(msgEl) {
  if (isServer() && state.server.member) {
    const res = await adminApi().putSettings({ area: state.settings.area, fxRates: state.settings.rates, staleHours: state.settings.staleHours, replyHours: state.settings.replyHours ?? null });
    if (!res.ok) { fieldMsg(msgEl, 'error', '저장하지 못했습니다.'); serverFail(res); return; }
    fieldMsg(msgEl, 'ok', '저장됨 · 3명에게 적용');
  } else {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.localSettings)); } catch { /* 이번 화면에서만 */ }
    fieldMsg(msgEl, 'ok', '저장됨 · 이 브라우저');
  }
  render();
}

function setSource(src) {
  state.source = src;
  state.msg = null;
  useSettings();
  render();
  if (src === 'server' && state.server.member && !state.server.loaded && !state.server.loading) loadServer();
}

// ── 화면 ──────────────────────────────────────────────
function renderToolbar() {
  $('count-browser').textContent = String(store.list().length);
  $('count-file').textContent = state.file ? String(state.file.records.length) : '—';
  $('count-server').textContent = state.server.loaded ? String(state.server.records.length) : '—';
  for (const s of ['server', 'browser', 'file']) $(`src-${s}`).setAttribute('aria-selected', String(state.source === s));
  $('src-file').disabled = !state.file;
  $('btn-clear').hidden = state.source !== 'browser';
  $('btn-sample').hidden = state.source !== 'browser';
  $('server-refresh').disabled = state.server.loading;

  // 안내 줄(#src-note, role=status)은 두 화면이 같이 쓰는 한 곳 — 확보 상품 화면에서는 동작 결과만(15차 QA B-1)
  if (!state.msg) unpinNote();
  if (state.view !== 'apps') {
    note(state.msg ? state.msg.kind : '', state.msg ? state.msg.text : '');
    if (state.msg && state.msg.fresh) pinNote();
    return;
  }
  // 우선순위: 깨진 데이터 > 방금 한 동작의 결과 > 출처별 기본 안내
  if (state.source === 'browser' && store.isCorrupt()) {
    note('error', '이 브라우저에 저장된 테스트 데이터가 깨져 있습니다. 「이 브라우저 데이터 비우기」로 초기화해 주세요.');
  } else if (state.server.loading && isServer()) {
    note('', '서버에서 불러오는 중…');
  } else if (state.msg) {
    note(state.msg.kind, state.msg.text);
    if (state.msg.fresh) pinNote();
  } else if (isServer()) {
    note('', '서버 DB 의 신청입니다. 상태·재고 확인·설정을 바꾸면 3명 모두에게 바로 반영됩니다.');
  } else if (state.source === 'file' && state.file) {
    note(state.file.dirty ? 'warn' : '', `파일: ${state.file.name}` + (state.file.dirty ? ' — 바꾼 내용은 파일에 저장되지 않았습니다. 「JSON 내보내기」로 받아 두세요.' : ' — 바꾼 내용은 「JSON 내보내기」로 저장합니다.'));
  } else {
    note('', '테스트 모드 신청(신청 화면 ?demo=1)이 여기에 쌓입니다.');
  }
}

// 동작 결과 한 줄 — 다음 동작(출처 전환·저장)까지 유지. 새 결과는 6초 동안 화면 위에 붙여 둔다(스크롤해 내려와 있어도 보이게 · 15차 QA B-1)
function flash(kind, text) { state.msg = { kind, text, fresh: true }; }
let pinTimer = 0;
function pinNote() {
  state.msg.fresh = false;
  const el = $('src-note');
  el.classList.add('is-fresh');
  clearTimeout(pinTimer);
  pinTimer = setTimeout(() => el.classList.remove('is-fresh'), 6000);
}
function unpinNote() { clearTimeout(pinTimer); $('src-note').classList.remove('is-fresh'); }

function renderKpis(all) {
  const s = summarize(all);
  const items = [{ key: '', label: '전체', v: s.total }, ...STATUSES.map((x) => ({ key: x.key, label: x.label, v: s[x.key] }))];
  $('kpis').replaceChildren(...items.map((it) => h('button', {
    type: 'button', class: 'kpi', 'aria-pressed': String(state.filter.status === it.key),
    onclick: () => { state.filter.status = it.key; $('f-status').value = it.key; render(); },
  }, h('div', { class: 'k', text: it.label }), h('div', { class: 'v', text: String(it.v) }))));
}

function emptyText() {
  if (isServer()) return state.server.member ? '서버 DB 에 신청이 없습니다.' : '로그인하면 서버 DB 의 신청이 여기에 보입니다.';
  return state.source === 'browser' ? '이 브라우저에 저장된 신청이 없습니다.' : '파일에 신청이 없습니다.';
}

// 지금 거르기 · 정렬로 보이는 신청들(목록 · 「다음 신청」이 같은 순서를 쓴다)
function visibleRows(all) {
  const opts = stockOpts();
  // 바로 구매 요청은 재고 확인 대상이 아니다 — 재고 필터를 걸면 뺀다(3차 QA B-1)
  return sortRecords(filterRecords(all, state.filter).filter((r) => !(state.filter.stock && r.itemId) && matchesStockFilter(r, state.filter.stock, opts)), state.filter.sort);
}

// 거르기 알약(3단계 B3) — 상태 · 검색으로 거른 뒤의 건수
function renderPills(all) {
  const opts = stockOpts();
  const base = filterRecords(all, state.filter);
  $('stock-pills').replaceChildren(...STOCK_PILLS.map((p) => {
    const n = p.key ? base.filter((r) => !r.itemId && matchesStockFilter(r, p.key, opts)).length : base.length;
    return h('button', {
      type: 'button', class: 'pill', 'aria-pressed': String(state.filter.stock === p.key),
      onclick: () => { state.filter.stock = p.key; render(); },
    }, p.label, h('span', { class: 'pill-n', text: ` ${n}` }));
  }));
}

// 펼친 카드 아래 「다음 신청」 — 지금 목록에서 바로 다음 카드를 열고 그리로(3단계 B3)
function openNext(id) {
  const rows = visibleRows(records());
  const i = rows.findIndex((r) => r.id === id);
  const next = i >= 0 ? rows[i + 1] : null;
  if (!next) { flash('', '다음 신청이 없습니다.'); render(); return; }
  state.open.delete(id);
  state.open.add(next.id);
  render();
  const el = document.querySelector(`details.app-card[data-id="${CSS.escape(next.id)}"]`);
  if (el) { el.scrollIntoView({ block: 'start' }); el.querySelector('summary').focus({ preventScroll: true }); }
}

function renderList(all) {
  renderPills(all);
  const rows = visibleRows(all);
  const list = $('list');
  if (!all.length) {
    list.replaceChildren(h('div', { class: 'empty' },
      h('p', { text: emptyText() }),
      state.source === 'browser' ? h('p', {}, '신청 화면을 ', ext('./?demo=1', '테스트 모드'), '로 열어 신청하거나, 위의 「샘플 넣기」·「JSON 열기」를 써 보세요.') : null));
    return;
  }
  if (!rows.length) {
    list.replaceChildren(h('div', { class: 'empty' }, h('p', { text: '조건에 맞는 신청이 없습니다.' })));
    return;
  }
  list.replaceChildren(...rows.map(renderCard));
}

// 고객 답 칩(4단계 B-3) — 구매할게요는 라임 테두리, 괜찮아요는 회색. 답이 없고 「찾았어요」 연락 뒤면 「답장 대기 n시간째」(기한을 넘기면 주황)
function replyTag(r) {
  const chip = replyChip(r);
  if (chip) return h('span', { class: `tag reply-chip ${chip.kind}`, title: '고객 답', text: chip.text });
  const wait = replyWaitText(r);
  if (!wait) return null;
  return h('span', { class: 'tag reply-wait' + (replyWaitIsLong(r, Date.now(), state.settings.replyHours) ? ' warn' : ''), title: `「찾았어요」 연락 뒤 답 기다린 시간 · 기한 ${state.settings.replyHours || 24}시간`, text: wait });
}

function renderCard(r) {
  const k = r.kream || null;
  const manual = r.manual || {};
  const brand = (k && k.brand) || manual.brand || '';
  const modelNo = (k && k.modelNo) || manual.modelNo || '';
  const title = (k && (k.nameKo || k.name)) || (manual.modelNo ? `${manual.brand || ''} ${manual.modelNo}`.trim() : '상품 정보 없음');
  const quote = sizeQuoteFor(r);
  const img = k && typeof k.image === 'string' && k.image.startsWith('https://') ? k.image : null;
  const revealed = state.reveal.has(r.id);
  const stock = stockSummary(r, stockOpts());
  const stockTone = stock.buyable ? 'ok' : (stock.needsCheck ? 'warn' : 'none');
  const assignee = r.assigneeId ? state.server.members.find((m) => m.id === r.assigneeId) : null;

  const statusSel = h('select', {
    class: 'status-sel', 'data-status': r.status, 'aria-label': '상태',
    onclick: (e) => e.stopPropagation(),
    onchange: (e) => ops.setStatus(r, e.target.value),
  }, ...STATUSES.map((s) => h('option', { value: s.key, selected: s.key === r.status }, s.label)),
  STATUSES.some((s) => s.key === r.status) ? null : h('option', { value: r.status, selected: true }, statusLabel(r.status)));

  const summary = h('summary', {},
    h('div', { class: 'thumb' }, img ? h('img', { src: img, alt: '', referrerpolicy: 'no-referrer', loading: 'lazy' }) : '이미지 없음'),
    h('div', { class: 'sum-prod' },
      h('div', { class: 'cell-k clip' }, brand || '브랜드 미상', waitText(r) ? h('span', { class: 'tag wait' + (waitIsLong(r, Date.now(), state.settings.staleHours) ? ' warn' : ''), title: '접수 뒤 기다린 시간', text: waitText(r) }) : null,
        replyTag(r),
        r.source === 'sample' ? h('span', { class: 'tag', text: '샘플' }) : null, r.source === 'demo' ? h('span', { class: 'tag', text: '테스트' }) : null,
        r.itemId ? h('span', { class: 'tag buy-tag', text: '바로 구매' }) : null,
        assignee ? h('span', { class: 'tag', text: `담당 ${assignee.name}` }) : null),
      h('div', { class: 'cell-v clip', text: title }),
      h('div', { class: 'cell-s mono clip', text: modelNo || '모델번호 없음' }),
      // 좁은 화면(사이즈·신청자 칸이 숨을 때)만 — 사이즈 · 이름 · 접수 시각 · 접수번호
      h('div', { class: 'cell-s clip sum-meta' }, `${r.size || '—'} · ${r.name || '—'} · ${formatKst(r.receivedAt)} `, h('span', { class: 'mono rid', text: r.id }))),
    h('div', { class: 'hide-md' },
      h('div', { class: 'cell-k', text: '사이즈' }),
      h('div', { class: 'cell-v', text: r.size || '—' }),
      h('div', { class: 'cell-s', text: quote ? `${quote.price} · ${quote.basis}` : 'KREAM 시세 없음' })),
    h('div', { class: 'hide-md' },
      h('div', { class: 'cell-k clip' }, formatKst(r.receivedAt), ' ', h('span', { class: 'mono rid', text: r.id })),
      h('div', { class: 'cell-v clip', text: r.name || '—' }),
      h('div', { class: 'cell-s mono', text: revealed ? formatPhone(r.phone) : maskPhone(r.phone) })),
    // 바로 구매 요청은 이미 확보한 상품이다 — 재고 배지·「재고 기록」 대신 그 확보 상품으로 가는 길(3차 QA B-1)
    r.itemId
      ? h('div', { class: 'sum-stock' },
        h('div', { class: 'cell-k', text: '확보 상품' }),
        h('button', { type: 'button', class: 'stock-badge item-link', title: '확보 상품 화면에서 열기', onclick: (e) => { e.preventDefault(); e.stopPropagation(); openItem(r.itemId); } }, `${itemsView.titleOf(r.itemId) || r.itemId} →`))
      : h('div', { class: 'sum-stock' },
        h('div', { class: 'cell-k', text: '재고' }),
        h('div', { class: `stock-badge ${stockTone}`, text: stock.label, title: stock.label })),
    statusSel,
    // 좁은 화면에서만 보인다 — 매장에서 펼쳐 05 까지 내려가지 않고 바로 기록(2차 QA U-5)
    r.itemId ? null : h('button', {
      type: 'button', class: 'rec-btn', text: '05 재고 기록하기',
      onclick: (e) => { e.preventDefault(); e.stopPropagation(); state.open.add(r.id); state.jumpToRecord = r.id; render(); },
    }));

  // 펼친 카드 아래 고정 줄(3단계 B3) — 상태 바꾸기 + 다음 신청. 좁은 화면은 화면 아래에 붙는다
  const bar = h('div', { class: 'card-bar' },
    h('label', { class: 'card-bar-k' }, '상태 ', h('select', {
      class: 'status-sel', 'data-status': r.status, 'aria-label': '상태 바꾸기',
      onchange: (e) => ops.setStatus(r, e.target.value),
    }, ...STATUSES.map((s) => h('option', { value: s.key, selected: s.key === r.status }, s.label)))),
    h('button', { type: 'button', class: 'btn-sm primary card-next', text: '다음 신청 →', onclick: () => openNext(r.id) }));
  const det = h('details', { class: 'app-card', 'data-id': r.id, open: state.open.has(r.id) }, summary, renderDetail(r, { k, brand, modelNo, revealed, stock }), bar);
  det.addEventListener('toggle', () => { if (det.open) state.open.add(r.id); else state.open.delete(r.id); });
  return det;
}

function linkList(items, empty) {
  if (!items.length) return h('p', { class: 'muted', text: empty });
  return h('ul', { class: 'links' }, ...items.map((it) => h('li', {}, ext(it.url, h('span', {}, it.country ? h('span', { class: 'country', text: it.country }) : null, it.label)))));
}

function renderDetail(r, { k, brand, modelNo, revealed, stock }) {
  const links = brandLinks({ brand, modelNo, name: k && k.name, area: state.settings.area });
  const kPrice = kreamPriceFor(r);
  const quote = sizeQuoteFor(r);
  const kUrl = kreamUrl(r.kreamUrl);

  // 1. KREAM — 사이즈별 시세 표가 길어(375 에서 530px) 좁은 화면은 한 줄 요약으로 접는다(3단계 B1). 정보가 없으면 직접 넣기 칸이 보이게 펼친다
  const kreamSum = [k && k.buyNowPrice ? `즉시 구매가 ${formatWon(k.buyNowPrice)}` : null, `${r.size || '사이즈'} ${quote ? quote.price : '시세 없음'}`].filter(Boolean).join(' · ');
  const kreamPanel = h('details', { class: 'panel kream-panel', open: !k || !narrowMq.matches },
    h('summary', {}, h('span', { class: 'n', text: '01' }), h('strong', { text: 'KREAM' }), h('span', { class: 'sub', text: ` · ${kreamSum}` })),
    h('dl', { class: 'kv' },
      h('dt', { text: '상품 주소' }), h('dd', {}, kUrl ? ext(kUrl, kUrl.replace('https://', '')) : (r.kreamUrl || '—')),
      h('dt', { text: '즉시 구매가' }), h('dd', { text: (k && formatWon(k.buyNowPrice)) || '—' }),
      h('dt', { text: `사이즈 ${r.size || ''}` }), h('dd', { text: quote ? `${quote.price} (${quote.basis})` : '시세 없음' }),
      h('dt', { text: '확인 시각' }), h('dd', { text: k ? formatKst(k.checkedAt) + (k.cached ? ' · 캐시' : '') : '—' })),
    k && Array.isArray(k.sizes) && k.sizes.length
      ? h('table', { class: 'mini-table' },
        h('thead', {}, h('tr', {}, ...['사이즈', '최근 거래', '판매 입찰', '구매 입찰'].map((t) => h('th', { text: t })))),
        h('tbody', {}, ...k.sizes.map((s) => h('tr', { class: String(s.size).toUpperCase() === String(r.size || '').toUpperCase() ? 'hl' : null },
          h('td', { text: s.size }),
          h('td', { text: s.recentPrice != null ? formatWon(s.recentPrice) + (s.recentAgo ? ` · ${s.recentAgo}` : '') : '—' }),
          h('td', { text: formatWon(s.lowestAsk) || '—' }),
          h('td', { text: formatWon(s.highestBid) || '—' })))))
      : h('div', {},
        h('p', { class: 'muted', text: '신청 당시 KREAM 정보가 없습니다(테스트 모드 신청이거나 서버 조회 실패). 브랜드·모델번호를 넣으면 아래 링크가 만들어집니다.' }),
        manualForm(r)));

  // 2~4. 공식 홈페이지 · 오프라인 · 해외(링크 전부). 자주 쓰는 셋은 맨 위 「찾아보기」 줄에도 있다
  const officialPanel = h('div', { class: 'panel link-panel' }, h('h3', {}, h('span', { class: 'n', text: '02' }), '공식 홈페이지'),
    linkList(links.official, '브랜드를 알 수 없어 링크를 만들지 못했습니다.'),
    links.known ? null : h('p', { class: 'muted', style: 'margin-top:8px', text: '등록되지 않은 브랜드 — 일반 검색으로 연결합니다.' }));
  const offlinePanel = h('div', { class: 'panel link-panel' }, h('h3', {}, h('span', { class: 'n', text: '03' }), '근처 오프라인 판매처'),
    linkList(links.offline, '브랜드를 알 수 없어 지도 검색을 만들지 못했습니다.'),
    h('p', { class: 'muted', style: 'margin-top:8px', text: `기준 지역: ${state.settings.area || '없음(지도에서 현재 위치 기준)'} — 위 「설정」에서 바꿉니다. 매장 재고는 전화·방문으로 확인합니다.` }));
  const overseasPanel = h('div', { class: 'panel link-panel' }, h('h3', {}, h('span', { class: 'n', text: '04' }), '해외 공식몰'),
    linkList(links.overseas, links.known ? '모델번호가 없어 해외 검색을 만들지 못했습니다.' : '등록된 해외 공식몰이 없는 브랜드입니다.'));

  // 3단계 B1 — 「찾아보기」 줄: 자주 쓰는 세 곳(새 탭) + 모델번호 · 상품명 · 사이즈 복사. 누르면 05 칸을 미리 채운다
  const copied = h('p', { class: 'sub find-status', role: 'status' });
  const copyBtn = (label, text, done) => text ? h('button', {
    type: 'button', class: 'btn-sm find-copy', text: label,
    onclick: async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(text); ok = true; } catch { /* 권한 없음 */ }
      copied.textContent = ok ? done : `복사하지 못했습니다 — 길게 눌러 복사하세요: ${text}`;
    },
  }) : null;
  const findLink = (link, label, kind, extra) => link ? h('a', {
    href: link.url, target: '_blank', rel: 'noopener noreferrer', class: 'find-link',
    onclick: () => {
      const p = findPrefill(kind, { brand, overseas: extra });
      if (p) { pendingPrefill.set(r.id, { ...p, label }); applyPrefill(r.id); }
    },
  }, label, h('span', { 'aria-hidden': 'true', text: ' ↗' })) : null;
  const officialLink = links.official.find((l) => l.label.includes('검색')) || links.official[0];
  const title = (k && (k.nameKo || k.name)) || '';
  const findPanel = h('div', { class: 'panel full find-row' },
    h('p', { class: 'find-k', text: '찾아보기 — 누르면 새 탭' }),
    h('div', { class: 'find-links' },
      findLink(officialLink, '공식몰', 'official'),
      findLink(links.offline[0], `${state.settings.area || '근처'} 매장`, 'offline'),
      findLink(links.overseas[0], links.overseas[0] ? `해외 ${links.overseas[0].country}` : '', 'overseas', links.overseas[0])),
    links.official.length || links.offline.length ? null : h('p', { class: 'muted', text: '브랜드를 알 수 없어 찾기 링크를 만들지 못했습니다 — 01 에서 브랜드 · 모델번호를 넣어 주세요.' }),
    h('div', { class: 'find-copies' },
      copyBtn(modelNo ? `${modelNo} 복사` : '', modelNo, '모델번호를 복사했습니다.'),
      copyBtn('상품명 복사', title, '상품명을 복사했습니다.'),
      copyBtn(r.size ? `사이즈 ${r.size} 복사` : '', r.size, '사이즈를 복사했습니다.')),
    copied);

  if (r.itemId) {
    // 바로 구매 요청 — 이미 확보한 상품이라 판매처 찾기(02~04)·재고 확인(05)이 필요 없다(3차 QA B-1)
    const itemPanel = h('div', { class: 'panel full' }, h('h3', {}, h('span', { class: 'n', text: '02' }), '바로 구매 요청'),
      h('p', { class: 'muted', text: `이미 확보해 둔 상품(${itemsView.titleOf(r.itemId) || r.itemId})에 들어온 구매 요청입니다. 재고 확인은 필요 없습니다 — 연락하고, 예약은 확보 상품 화면에서 고릅니다.` }),
      h('div', { class: 'row-actions', style: 'margin-top:8px' }, h('button', { type: 'button', class: 'btn-sm primary', text: '확보 상품 화면에서 열기', onclick: () => openItem(r.itemId) })));
    return h('div', { class: 'detail' }, kreamPanel, itemPanel, customerPanel(r, revealed));
  }
  return h('div', { class: 'detail' }, findPanel, kreamPanel, officialPanel, offlinePanel, overseasPanel, stockPanel(r, kPrice, stock), customerPanel(r, revealed));
}

function manualForm(r) {
  const m = r.manual || {};
  const b = h('input', { type: 'text', placeholder: '브랜드 (예: Nike)', value: m.brand || '', maxlength: '40', 'aria-label': '브랜드' });
  const mo = h('input', { type: 'text', placeholder: '모델번호 (예: DD1391-100)', value: m.modelNo || '', maxlength: '30', 'aria-label': '모델번호' });
  return h('div', { class: 'manual' }, b, mo, h('button', {
    type: 'button', class: 'btn-sm', text: '적용',
    onclick: () => ops.setManual(r, { brand: b.value.trim(), modelNo: mo.value.trim().toUpperCase() }),
  }));
}

// 05. 재고 확인 — 고객이 보낸 상품·사이즈를 어디서, 언제 확인했나(지금은 전부 수동 기록)
function stockPanel(r, kPrice, stock) {
  const typeLabel = (t) => (CANDIDATE_TYPES.find((x) => x.key === t) || { label: t }).label;
  const want = String(r.size || '').trim().toUpperCase();

  // 신청 사이즈 → 최근 확인 → 살 수 있는 곳 순, 그 안에서는 원화 싼 순
  const rows = stock.checks.slice().sort((a, b) =>
    (b.sameSize - a.sameSize) || (a.stale - b.stale)
    || ((STOCK_STATES.findIndex((s) => s.key === a.stock)) - (STOCK_STATES.findIndex((s) => s.key === b.stock)))
    || ((toKrw(a.price, a.currency, state.settings.rates) ?? Infinity) - (toKrw(b.price, b.currency, state.settings.rates) ?? Infinity)));

  const table = rows.length
    ? h('table', { class: 'mini-table stock-table' },
      h('thead', {}, h('tr', {}, ...['확인', '판매처', '종류', '사이즈', '재고', '가격', '원화', 'KREAM 대비', '메모', ''].map((t) => h('th', { text: t })))),
      h('tbody', {}, ...rows.map((c) => {
        const krw = toKrw(c.price, c.currency, state.settings.rates);
        const isBest = stock.cheapest && c.id === stock.cheapest.id;
        const buyable = STOCK_STATES.some((s) => s.key === c.stock && s.buyable);
        const cmpWanted = buyable && (isBest || (c.sameSize && !c.stale)); // 못 사는 곳은 비교하지 않는다
        const cmp = cmpWanted ? compareToKream(krw, kPrice) : null;
        const cmpText = cmp ? cmp.label.replace('KREAM 대비 ', '') : (cmpWanted && krw != null && kPrice == null ? '시세 미확인' : '—');
        const url = httpUrl(c.url);
        const stockSel = h('select', {
          class: `stock-sel s-${c.stock}`, 'aria-label': `${c.name} 재고 상태`,
          onchange: (e) => ops.updateCheck(r, c.id, { stock: e.target.value }),
        }, ...STOCK_STATES.map((s) => h('option', { value: s.key, selected: s.key === c.stock }, s.label)));
        return h('tr', { class: [isBest ? 'hl' : '', c.stale ? 'stale' : '', c.sameSize ? '' : 'other'].filter(Boolean).join(' ') || null },
          h('td', { class: 'left c-when' },
            h('div', { text: ago(c.at) }),
            h('div', { class: 'sub' }, formatKst(c.at), ' · ', METHOD_LABELS[c.method] || '수동', c.checkedBy ? ` · ${c.checkedBy}` : '', c.stale ? h('span', { class: 'tag warn', text: '오래됨' }) : null),
            h('button', { type: 'button', class: 'link-btn', text: '지금 다시 확인함', onclick: () => ops.updateCheck(r, c.id, {}) })),
          h('td', { class: 'left c-name' }, url ? ext(url, c.name) : c.name, isBest ? h('span', { class: 'cheapest', text: stock.cheapestStale ? '최저(오래됨)' : '최저' }) : null,
            // 3단계 B4 — 살 수 있는 기록에서 바로 확보 상품 등록(KREAM 주소 · 사이즈만 채움)
            buyable ? h('button', { type: 'button', class: 'link-btn to-item', text: '확보 상품으로 등록 →', onclick: () => registerFromCheck(r) }) : null),
          h('td', { class: 'c-type', text: typeLabel(c.type) }),
          h('td', { class: 'c-size' }, c.size || '—', c.sameSize ? null : h('span', { class: 'tag', text: '다른 사이즈' })),
          h('td', { class: 'c-stock' }, stockSel),
          h('td', { class: 'c-price', 'data-label': '가격', text: c.price == null ? '미기록' : (c.currency === 'KRW' ? formatWon(c.price) : `${Number(c.price).toLocaleString('ko-KR')} ${c.currency}`) }),
          h('td', { class: 'c-krw', 'data-label': '원화', text: c.price == null ? '—' : (krw != null ? formatWon(krw) : '환율 필요') }),
          h('td', { class: 'c-cmp' + (cmp ? (cmp.cheaper ? ' diff-neg' : ' diff-pos') : ''), 'data-label': 'KREAM 대비', text: cmpText }),
          h('td', { class: 'left c-note', text: c.note || '' }),
          h('td', { class: 'c-x' }, h('button', {
            type: 'button', class: 'x-btn', 'aria-label': `${c.name} 확인 기록 삭제`, text: '✕',
            onclick: () => ops.removeCheck(r, c.id),
          })));
      })))
    : h('p', { class: 'muted', text: '아직 확인한 곳이 없습니다. 위 02~04 링크로 공식몰·매장·해외를 확인하고 결과를 아래에 기록하세요.' });

  const f = {
    type: h('select', { 'aria-label': '종류' }, ...CANDIDATE_TYPES.map((t) => h('option', { value: t.key }, t.label))),
    name: h('input', { type: 'text', placeholder: '판매처 (예: 나이키 강남점)', maxlength: '60', 'aria-label': '판매처' }),
    size: h('input', { type: 'text', value: want, maxlength: '20', 'aria-label': '확인한 사이즈' }),
    stock: h('select', { 'aria-label': '재고 상태' }, ...STOCK_STATES.map((s) => h('option', { value: s.key }, s.label))),
    price: h('input', { type: 'text', inputmode: 'decimal', placeholder: '가격(모르면 비움)', 'aria-label': '가격' }),
    currency: h('select', { 'aria-label': '통화' }, ...CURRENCIES.map((c) => h('option', { value: c }, c))),
    url: h('input', { type: 'url', placeholder: 'https://… (선택)', 'aria-label': '주소' }),
    note: h('input', { type: 'text', placeholder: '메모 (수량·통화한 직원 등)', maxlength: '200', 'aria-label': '메모' }),
  };
  // 같은 신청에서 이어 기록할 때 종류·통화·사이즈는 직전 값 유지(U-3) — 판매처·가격·주소·메모만 비우고 커서는 판매처로
  const last = state.checkForm.get(r.id);
  if (last) {
    f.type.value = last.type;
    f.currency.value = last.currency;
    f.size.value = last.size;
    if (last.focus) { last.focus = false; setTimeout(() => f.name.focus(), 0); }
  }
  // 접힌 카드의 「재고 기록」으로 들어왔으면 기록 칸으로 바로(2차 QA U-5)
  if (state.jumpToRecord === r.id) {
    state.jumpToRecord = null;
    setTimeout(() => { f.name.scrollIntoView({ block: 'center' }); f.name.focus({ preventScroll: true }); }, 0);
  }
  const err = h('p', { class: 'form-err', 'aria-live': 'polite' });
  // 국내(공식몰·오프라인)를 고르면 통화를 원화로 — 해외(EUR) 기록 뒤 이어 적을 때 통화가 남지 않게(3차 QA U-6)
  const domestic = () => f.type.value === 'official' || f.type.value === 'offline';
  for (const ev of ['change', 'input']) f.type.addEventListener(ev, () => {
    if (domestic() && f.currency.value !== 'KRW') { f.currency.value = 'KRW'; delete f.currency.dataset.autofill; delete f.currency.dataset.manual; }
  });
  // 13차 QA B-1 — 운영자가 직접 고른 통화 · 비운 판매처를 기억한다(미리 채움이 덮지 않게 · 빈칸이면 표시 지움)
  f.currency.addEventListener('change', () => { if (!prefilling) { f.currency.dataset.manual = '1'; delete f.currency.dataset.autofill; } });
  f.name.addEventListener('input', () => { if (!f.name.value.trim()) delete f.name.dataset.autofill; });
  const add = h('button', {
    type: 'button', class: 'btn-sm primary', text: '기록',
    onclick: () => {
      if (domestic() && f.currency.value !== 'KRW') { err.textContent = `국내 판매처인데 통화가 ${f.currency.value} 입니다 — 맞다면 종류를 「해외」나 「기타」로 바꿔 주세요.`; return; }
      const v = validateCheck({ type: f.type.value, name: f.name.value, size: f.size.value, stock: f.stock.value, price: f.price.value, currency: f.currency.value, url: f.url.value, note: f.note.value });
      if (!v.ok) { err.textContent = Object.values(v.errors).join(' '); return; }
      state.checkForm.set(r.id, { type: v.value.type, currency: v.value.currency, size: v.value.size, focus: true });
      pendingPrefill.delete(r.id); // 미리 채운 값은 한 번 기록하면 끝(3단계 B1) — 표시도 지운다(13차 QA B-1)
      for (const el of [f.name, f.currency]) { delete el.dataset.autofill; delete el.dataset.manual; }
      ops.addCheck(r, v.value);
    },
  });

  // 좁은 화면 한 손 기록(2단계 2-3) — 판매처 · 가격 + 큰 버튼 「재고 있음」 「품절」이 곧 「기록」. 나머지는 「더 적기」에 접는다.
  // 같은 칸(f)과 같은 「기록」 동작(검사 · 직전 값 유지 · 국내 통화 막기)을 그대로 쓰고, 상태만 버튼이 정한다
  const submit = (stockKey) => { f.stock.value = stockKey; add.click(); };
  const sum = h('span', {});
  const unit = h('span', { class: 'qf-unit', 'aria-hidden': 'true' });
  const refresh = () => {
    sum.textContent = ` · ${typeLabel(f.type.value)} · 사이즈 ${f.size.value.trim() || '—'} · ${f.currency.value}`;
    unit.textContent = f.currency.value === 'KRW' ? '원' : f.currency.value;
  };
  for (const el of [f.type, f.size, f.currency]) for (const ev of ['change', 'input']) el.addEventListener(ev, refresh);
  refresh();
  const quickForm = () => h('div', { class: 'quick-form' },
    h('label', { class: 'qf-field' }, '판매처', f.name),
    h('label', { class: 'qf-field' }, h('span', {}, '가격 ', h('span', { class: 'sub', text: '· 모르면 비워 두세요' })), h('span', { class: 'qf-price' }, f.price, unit)),
    h('div', { class: 'qf-actions' },
      h('button', { type: 'button', class: 'qf-btn primary', text: '재고 있음', onclick: () => submit('in') }),
      h('button', { type: 'button', class: 'qf-btn', text: '품절', onclick: () => submit('out') })),
    h('p', { class: 'sub qf-hint', text: '누르면 그 상태로 바로 기록합니다. 판매처만 적어도 됩니다.' }),
    h('details', {
      class: 'qf-more', open: state.moreOpen.has(r.id),
      ontoggle: (e) => { if (e.currentTarget.open) state.moreOpen.add(r.id); else state.moreOpen.delete(r.id); },
    },
    h('summary', {}, h('strong', { text: '더 적기' }), sum),
    h('div', { class: 'qf-grid' },
      h('label', {}, '종류', f.type), h('label', {}, '확인한 사이즈', f.size), h('label', {}, '통화', f.currency),
      h('label', {}, '주소(선택)', f.url), h('label', { class: 'qf-wide' }, '메모', f.note)),
    h('p', { class: 'sub qf-other-k', text: '다른 상태로 기록' }),
    h('div', { class: 'qf-other' },
      h('button', { type: 'button', class: 'btn-sm', text: '소량', onclick: () => submit('low') }),
      h('button', { type: 'button', class: 'btn-sm', text: '확인 불가', onclick: () => submit('unknown') }))),
    err);

  const bestCmp = stock.cheapest ? compareToKream(stock.cheapest.krw, kPrice) : null;
  const prefillHint = h('p', { class: 'find-hint', role: 'status', hidden: true });
  stockForms.set(r.id, { f, hint: prefillHint });
  if (pendingPrefill.has(r.id)) setTimeout(() => applyPrefill(r.id), 0); // 다시 그려진 칸에도 채운다
  return h('div', { class: 'panel full stock-panel' },
    h('h3', {}, h('span', { class: 'n', text: '05' }), `재고 확인 — 신청 사이즈 ${want || '미지정'}`),
    prefillHint,
    h('p', { class: 'stock-line' },
      h('span', { class: `stock-badge ${stock.buyable ? 'ok' : (stock.needsCheck ? 'warn' : 'none')}`, text: stock.label }),
      bestCmp ? h('span', { class: bestCmp.cheaper ? 'diff-neg' : 'diff-pos', text: ` ${bestCmp.label}(KREAM 수수료·배송비 전)` })
        : (stock.cheapest && kPrice == null ? h('span', { class: 'sub', text: ` KREAM 대비 — (사이즈 ${want || '?'} 시세 미확인)` }) : null),
      h('span', { class: 'sub', text: ` · 최근 확인 기준 ${state.settings.staleHours}시간(설정) · 오래된 확인 ${stock.stale}건` + (stock.otherSize ? ` · 다른 사이즈 ${stock.otherSize}건` : '') })),
    table,
    narrowMq.matches ? quickForm() : h('div', { class: 'cand-form stock-form' }, f.type, f.name, f.size, f.stock, f.price, f.currency, f.url, f.note, add, err),
    h('p', { class: 'muted', style: 'margin-top:6px', text: '재고 확인은 구매가 아닙니다 — 실제로 사면 위 상태를 「확보」로 바꾸세요. 지금 기록은 전부 사람이 확인한 수동 기록입니다. 해외 원화 = 물품가 × 환율(카드 수수료·관세·부가세·배송비 별도).' }));
}

// 서버 출처에서만 — 담당자 · 상태 변경 이력
function serverExtras(r) {
  if (!isServer()) return [];
  const assignee = h('select', {
    'aria-label': '담당자', class: 'assignee-sel',
    onchange: (e) => ops.setAssignee(r, e.target.value ? Number(e.target.value) : null),
  }, h('option', { value: '' }, '담당자 없음'), ...state.server.members.map((m) => h('option', { value: String(m.id), selected: m.id === r.assigneeId }, m.name)));

  const hist = state.history.get(r.id);
  const histBox = hist
    ? (hist.length
      ? h('ol', { class: 'history' }, ...hist.map((x) => h('li', {},
        h('span', { class: 'mono', text: formatKst(x.changedAt) }), ' ',
        x.note && x.fromStatus === x.toStatus ? x.note : `${x.fromStatus ? statusLabel(x.fromStatus) : '—'} → ${statusLabel(x.toStatus)}`, // 4단계 — 「고객 답: 구매할게요」
        h('span', { class: 'sub', text: x.changedBy ? ` · ${x.changedBy.name}` : '' }))))
      : h('p', { class: 'muted', text: '아직 상태를 바꾼 적이 없습니다.' }))
    : h('button', {
      type: 'button', class: 'btn-sm', text: '상태 변경 이력 보기',
      onclick: async () => {
        const res = await adminApi().history(r.id);
        if (!res.ok) { serverFail(res); return; }
        state.history.set(r.id, res.data.history || []);
        render();
      },
    });
  return [h('dt', { text: '담당자' }), h('dd', {}, assignee), h('dt', { text: '상태 이력' }), h('dd', {}, histBox), ...caseRow(r)];
}

// 「사례로 공개」(개편 A-3) — 완료·취소 신청만, 기본 꺼짐. 켜면 날짜·브랜드·상품명·사이즈·결과만 첫 페이지·소개 페이지에 나간다
function caseRow(r) {
  const choices = caseChoices(r.status);
  if (!choices.length) return [h('dt', { text: '사례 공개' }), h('dd', { class: 'muted', text: '완료나 취소된 신청만 공개할 수 있습니다.' })];
  const cur = r.case && r.case.result;
  const k = r.kream || null;
  const noProduct = !cur && !(k && (k.nameKo || k.name)); // 서버는 상품명이 없으면 거절한다(no_product)
  const saved = state.caseErr.get(r.id);
  const err = saved && (!saved.noProduct || noProduct) ? saved.text : ''; // KREAM 정보가 채워진 뒤 다시 받으면 옛 거절 이유는 감춘다
  const sel = h('select', {
    'aria-label': '사례로 공개', class: 'assignee-sel',
    onchange: (e) => ops.setCase(r, e.target.value),
  }, h('option', { value: '' }, '공개 안 함'), ...choices.map((v) => h('option', { value: v, selected: v === cur }, `공개 — ${CASE_RESULTS[v].admin}`)));
  return [h('dt', { text: '사례 공개' }), h('dd', {}, sel,
    // 10차 QA B-2 — 점 앞이 비어 보이지 않게 결과 이름부터
    cur ? h('p', { class: 'sub', style: 'margin:4px 0 0', text: `${CASE_RESULTS[cur].admin} · ${r.case.date} 날짜로 공개 중` }) : null,
    err ? h('p', { class: 'form-err', role: 'alert', style: 'margin:4px 0 0', text: `${err}${noProduct ? ' KREAM 정보가 채워지면(접수 후 최대 30분) 다시 고르세요.' : ''}` })
      : noProduct ? h('p', { class: 'sub', style: 'margin:4px 0 0', text: 'KREAM 정보가 아직 없습니다 — 채워진 뒤(접수 후 최대 30분) 공개할 수 있습니다.' }) : null,
    h('p', { class: 'muted', style: 'margin:4px 0 0', text: '이름·번호·가격은 나가지 않습니다 — 날짜·브랜드·상품명·사이즈·결과만.' }))];
}

// 연락 문구(3단계 B2 · 4단계 B-2) — 「찾았어요」 · 「못 찾았어요」 두 종류. 고친 글은 다시 그려져도 남는다(이 화면 안에서만, 종류마다 따로)
const contactEdits = new Map(); // `신청 id:종류` → 운영자가 고친 글
const contactKinds = new Map(); // 신청 id → 운영자가 고른 종류(안 고르면 기록으로 정한 기본값)
const statusUrls = new Map(); // 신청 id → 진행 상황 확인 링크('' = 서버가 아직 못 만듦, 없으면 받는 중)
const KIND_LABEL = { found: '찾았어요', not_found: '못 찾았어요' };

// 확인 링크(4단계 B-1) — 서버는 STATUS_SECRET 으로 만든 토큰, 브라우저 · 파일 출처는 테스트 화면(demo)용 가짜 토큰
function statusUrlFor(r) {
  const page = new URL('status.html', location.href);
  if (!isServer()) { page.search = `?demo=1&t=${encodeURIComponent(r.id)}.demo`; return page.href; }
  if (statusUrls.has(r.id)) return statusUrls.get(r.id);
  statusUrls.set(r.id, null); // 받는 중 — 두 번 부르지 않는다
  adminApi().statusLink(r.id).then((res) => {
    if (res.ok && res.data && typeof res.data.token === 'string') { page.search = `?t=${encodeURIComponent(res.data.token)}`; statusUrls.set(r.id, page.href); } else statusUrls.set(r.id, '');
    if (res.error && res.error.kind === 'auth') { serverFail(res); return; }
    render();
  });
  return null;
}

function contactBox(r) {
  if (r.itemId) return null; // 바로 구매 요청은 확보 상품 화면에서 연락 · 예약
  const k = r.kream || null;
  const title = (k && (k.nameKo || k.name)) || '';
  const kind = contactKinds.get(r.id) || defaultContactKind(r);
  const url = statusUrlFor(r);
  const draft = kind === 'not_found' ? notFoundDraft(r, { title, statusUrl: url || '' }) : contactDraft(r, { title, statusUrl: url || '' });
  const pills = h('div', { class: 'contact-kinds', role: 'group', 'aria-label': '문구 종류' }, ...['found', 'not_found'].map((v) => h('button', {
    type: 'button', class: 'pill', 'aria-pressed': String(kind === v), text: KIND_LABEL[v],
    onclick: () => { contactKinds.set(r.id, v); render(); },
  })));
  const reply = replyLine(r);
  const head = h('p', { class: 'contact-k' }, h('strong', { text: '연락 문구' }),
    h('span', { class: 'sub', text: kind === 'found' ? ' — 「재고 있음」 기록으로 채웠습니다. 가격은 직접 적어 주세요.' : ' — 이번엔 찾지 못했다고 알립니다. 새 약속(재입고 알림 등)은 넣지 않습니다.' }));
  if (!draft) {
    return h('div', { class: 'contact-box' }, h('p', { class: 'contact-k' }, h('strong', { text: '연락 문구' })), pills,
      h('p', { class: 'muted contact-empty', text: '05 에 「재고 있음」을 기록하면 연락 문구를 채웁니다.' }), reply);
  }
  const key = `${r.id}:${kind}`;
  const status = h('p', { class: 'sub contact-status', role: 'status' });
  const text = h('textarea', { class: 'contact-text', rows: '9', 'aria-label': '연락 문구', oninput: (e) => contactEdits.set(key, e.target.value) });
  text.value = contactEdits.get(key) ?? draft;
  const copy = async (value, done) => {
    let ok = false;
    try { await navigator.clipboard.writeText(value); ok = true; } catch { /* 권한 없음 */ }
    status.textContent = ok ? done : '복사하지 못했습니다 — 글을 길게 눌러 복사하세요.';
    return ok;
  };
  const sms = smsHref(r.phone, text.value);
  const smsLink = sms ? h('a', { class: 'contact-btn', href: sms, text: '문자로 열기', onclick: (e) => { e.currentTarget.href = smsHref(r.phone, text.value); ops.recordContact(r, kind); } }) : null;
  const linkNote = url === null ? '확인 링크를 받는 중입니다…'
    : url === '' ? '확인 링크를 아직 만들 수 없습니다(서버 설정 전) — 링크 없이 보냅니다.' : '';
  return h('div', { class: 'contact-box' },
    head, pills,
    text,
    h('p', { class: 'sub', text: kind === 'found'
      ? '상품명 · 사이즈 · 판매처 종류 · 접수번호 · 확인 링크만 넣습니다. 판매처 이름 · 기록한 가격(매입가) · 메모는 넣지 않습니다.'
      : '상품명 · 사이즈 · 확인 링크 · 접수번호만 넣습니다.' }),
    linkNote ? h('p', { class: 'sub contact-link-note', text: linkNote }) : null,
    h('div', { class: 'contact-actions' },
      h('button', { type: 'button', class: 'contact-btn primary', text: '문구 복사', onclick: async () => { if (await copy(text.value, '연락 문구를 복사했습니다.')) ops.recordContact(r, kind); } }),
      smsLink,
      r.phone ? h('button', { type: 'button', class: 'btn-sm', text: '번호 복사', onclick: () => copy(String(r.phone).replace(/\D/g, ''), '번호를 복사했습니다.') }) : null),
    status,
    reply);
}

// 「연락 보냄 · 시각」 + 고객 답(4단계 B-3). 「괜찮아요」면 「취소로 바꾸기」(묻고 나서)
function replyLine(r) {
  const c = r.contact && r.contact.at ? r.contact : null;
  const chip = replyChip(r);
  const wait = replyWaitText(r);
  if (!c && !chip) return null;
  const closed = ['paid', 'completed', 'canceled'].includes(r.status);
  return h('div', { class: 'contact-sent' },
    c ? h('span', { class: 'sub', text: `연락 보냄 · ${formatKst(c.at)} · ${KIND_LABEL[c.kind] || ''}` }) : null,
    chip ? h('span', { class: `tag reply-chip ${chip.kind}`, text: chip.text })
      : wait ? h('span', { class: 'tag reply-wait' + (replyWaitIsLong(r, Date.now(), state.settings.replyHours) ? ' warn' : ''), text: wait }) : null,
    chip && chip.kind === 'pass' && !closed ? h('button', {
      type: 'button', class: 'btn-sm', text: '취소로 바꾸기',
      onclick: () => { if (confirm('고객이 「괜찮아요」로 답했습니다. 상태를 「취소」로 바꿉니다.')) ops.setStatus(r, 'canceled'); },
    }) : null);
}

function customerPanel(r, revealed) {
  return h('div', { class: 'panel full' },
    h('h3', {}, h('span', { class: 'n', text: '06' }), '신청자'),
    contactBox(r),
    h('dl', { class: 'kv' },
      h('dt', { text: '접수번호' }), h('dd', { class: 'mono', text: r.id }),
      h('dt', { text: '접수 시각' }), h('dd', { text: formatKst(r.receivedAt) + ' (KST)' }),
      h('dt', { text: '이름' }), h('dd', { text: r.name || '—' }),
      h('dt', { text: '휴대폰' }), h('dd', {},
        h('span', { class: 'mono', text: revealed ? formatPhone(r.phone) : maskPhone(r.phone) }), ' ',
        h('button', { type: 'button', class: 'btn-sm', text: revealed ? '가리기' : '보기', onclick: () => { if (revealed) state.reveal.delete(r.id); else state.reveal.add(r.id); render(); } })),
      h('dt', { text: '요청사항' }), h('dd', { text: r.memo || '—' }),
      ...serverExtras(r)),
    h('div', { class: 'row-actions' }, h('button', { type: 'button', class: 'btn-sm danger', text: '이 신청 삭제', onclick: () => ops.removeApp(r) })));
}

function render() {
  renderToolbar();
  const all = records();
  renderKpis(all);
  renderList(all);
  renderView();
}

// ── 화면 전환: 신청 | 확보 상품(바로 구매) ─────────────────
// 확보 상품은 서버(DB)에서만 — 로그인한 세션 키로 부른다(신청 탭의 데이터 출처와 상관없이)
const itemsView = createItemsView({ root: $('items-view'), h, ext, getApi: adminApi, onFail: serverFail, onNotice: (kind, text) => { flash(kind, text); renderToolbar(); }, onRender: () => { renderView(); if (state.view === 'apps') renderList(records()); } }); // 신청 카드의 확보 상품 이름도 같이
// 해외 신청(global.html)도 서버에서만 — 오더 목록 · 줄 상태 · 방문 증빙 확인(admin-global.js)
const globalView = createGlobalView({ root: $('global-view'), h, ext, getApi: adminApi, onFail: serverFail, onNotice: (kind, text) => { flash(kind, text); renderToolbar(); }, onRender: () => renderView() });
function renderView() {
  for (const v of ['apps', 'items', 'global']) {
    $(`view-${v}`).setAttribute('aria-selected', String(state.view === v));
    $(`${v}-view`).hidden = state.view !== v;
  }
  const c = itemsView.count();
  $('count-items').textContent = c == null ? '—' : String(c);
  const g = globalView.count();
  $('count-global').textContent = g == null ? '—' : String(g);
}
function setView(v) {
  state.view = v;
  state.msg = null; // 다른 화면의 결과를 끌고 가지 않는다
  renderToolbar();
  renderView();
  if (v === 'items') itemsView.show();
  if (v === 'global') globalView.show();
}
// 신청 카드의 「확보 상품 →」 — 확보 상품 화면으로 가서 그 카드를 펼친다
function openItem(id) {
  state.view = 'items';
  renderView();
  itemsView.openItem(id);
}

// 「재고 있음」 기록 → 확보 상품 등록 칸(3단계 B4). 판매가 · 공개 설명 · 매입가는 비워 둔다 — 운영자가 직접 쓴다
function registerFromCheck(r) {
  state.view = 'items';
  renderView();
  itemsView.startRegister({ kreamUrl: r.kreamUrl, size: r.size, from: r.id });
}

// ── 설정 · 이벤트 ────────────────────────────────────
const rateInputs = {};
const rateMsgs = {};

function fillSettingsInputs() {
  $('set-area').value = state.settings.area;
  $('set-stale').value = String(state.settings.staleHours);
  $('set-reply').value = state.settings.replyHours == null ? '' : String(state.settings.replyHours);
  for (const [c, el] of Object.entries(rateInputs)) el.value = state.settings.rates[c] ?? '';
  // 출처를 바꾸면 이전 출처의 안내·오류 표시는 지운다
  for (const el of [$('set-area'), $('set-stale'), $('set-reply'), ...Object.values(rateInputs)]) el.removeAttribute('aria-invalid');
  for (const el of [$('msg-area'), $('msg-stale'), $('msg-reply'), ...Object.values(rateMsgs)]) fieldMsg(el, '', '');
  $('settings-scope').textContent = isServer() && state.server.settings ? '(서버 공용 — 3명 모두에게 적용)' : '(이 브라우저에만)';
}

// 잘못된 값은 저장하지 않고 칸 아래에 이유를 남긴다(B-3) — 3명 공용 설정이 한 번의 오타로 바뀌지 않게
function initSettings() {
  const area = $('set-area');
  area.addEventListener('change', () => { state.settings.area = area.value.trim(); persistSettings($('msg-area')); });

  const stale = $('set-stale');
  stale.addEventListener('change', () => {
    const v = parseStaleHours(stale.value);
    if (!v.ok) { stale.setAttribute('aria-invalid', 'true'); fieldMsg($('msg-stale'), 'error', v.error); return; }
    stale.removeAttribute('aria-invalid');
    stale.value = String(v.value);
    state.settings.staleHours = v.value;
    persistSettings($('msg-stale'));
  });

  // 답장 기한(4단계 B-3) — 비우면 고객 화면에 기한을 보이지 않고, 「답장 대기」는 24시간이 지나면 주황
  const reply = $('set-reply');
  reply.addEventListener('change', () => {
    const v = parseReplyHours(reply.value);
    if (!v.ok) { reply.setAttribute('aria-invalid', 'true'); fieldMsg($('msg-reply'), 'error', v.error); return; }
    reply.removeAttribute('aria-invalid');
    reply.value = v.value == null ? '' : String(v.value);
    state.settings.replyHours = v.value;
    persistSettings($('msg-reply'));
  });

  const box = $('set-rates');
  for (const c of CURRENCIES.filter((x) => x !== 'KRW')) {
    const msg = h('span', { class: 'field-msg', id: `msg-rate-${c}`, role: 'status' });
    const input = h('input', { type: 'text', inputmode: 'decimal', placeholder: c === 'JPY' ? '예: 9.3' : '예: 1400', 'aria-describedby': msg.id });
    input.addEventListener('change', () => {
      const v = checkRate(input.value);
      if (!v.ok) { input.setAttribute('aria-invalid', 'true'); fieldMsg(msg, 'error', v.error); return; }
      input.removeAttribute('aria-invalid');
      const rates = { ...state.settings.rates };
      if (v.value == null) delete rates[c]; else rates[c] = v.value;
      state.settings.rates = rates;
      persistSettings(msg);
    });
    rateInputs[c] = input;
    rateMsgs[c] = msg;
    box.append(h('label', {}, c === 'JPY' ? 'JPY (1엔당 원)' : `${c} (원)`, input, msg));
  }
  fillSettingsInputs();
}

function initFilters() {
  const sel = $('f-status');
  sel.replaceChildren(h('option', { value: '' }, '모든 상태'), ...STATUSES.map((s) => h('option', { value: s.key }, s.label)));
  sel.addEventListener('change', () => { state.filter.status = sel.value; render(); });
  $('f-q').addEventListener('input', (e) => { state.filter.q = e.target.value; render(); });
  $('f-sort').addEventListener('change', (e) => { state.filter.sort = e.target.value; render(); });
}

// 들어올 때 — 기억해 둔 로그인이 살아 있으면 바로 관리자 화면, 아니면 로그인 화면
function initGate() {
  $('src-server').addEventListener('click', () => setSource('server'));
  $('server-refresh').addEventListener('click', () => loadServer());
  $('server-logout').addEventListener('click', () => logout());
  $('err-clear-qa').addEventListener('click', () => clearQaErrors());
  $('err-line').addEventListener('click', () => {
    const open = $('err-panel').hidden;
    $('err-panel').hidden = !open;
    $('err-line').setAttribute('aria-expanded', String(open));
    if (open) $('err-panel').scrollIntoView({ block: 'start' });
  });

  $('gate-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('gate-submit');
    btn.disabled = true;
    gateMsg('확인 중…', 'info');
    const ok = await loginWithPassword($('gate-id').value, $('gate-pw').value, $('gate-remember').checked);
    $('gate-pw').value = ''; // 비밀번호는 성공·실패와 상관없이 지운다
    if (ok) $('gate-id').value = '';
    btn.disabled = false;
  });

  if (!CONFIG.apiBaseUrl) {
    showGate('서버 주소가 설정되지 않아 로그인할 수 없습니다(assets/js/config.js).');
    $('gate-submit').disabled = true;
    return;
  }
  const saved = readKey();
  if (looksLikeKey(saved)) {
    showGate('로그인 상태를 확인하는 중…', 'info');
    useSession(saved, (() => { try { return localStorage.getItem(KEY_STORAGE) === saved; } catch { return false; } })());
  } else {
    showGate();
  }
}

function initToolbar() {
  $('src-browser').addEventListener('click', () => setSource('browser'));
  $('src-file').addEventListener('click', () => { if (state.file) setSource('file'); });

  $('file-input').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { records: recs, skipped } = normalizeImported(JSON.parse(await file.text()));
      state.file = { name: file.name, records: recs, dirty: false };
      setSource('file');
      state.msg = skipped ? { kind: 'warn', text: `파일: ${file.name} — 접수번호가 없는 ${skipped}건은 건너뛰었습니다.` } : null;
      render();
    } catch (err) {
      flash('error', `파일을 읽지 못했습니다: ${err instanceof SyntaxError ? 'JSON 형식이 아닙니다.' : err.message}`);
      render();
    }
  });

  $('btn-sample').addEventListener('click', async () => {
    try {
      const res = await fetch('assets/demo/sample-applications.json', { cache: 'no-store' });
      const { records: loaded } = normalizeImported(await res.json());
      const sample = shiftSampleTimes(loaded, Date.now());
      const have = new Set(store.list().map((r) => r.id));
      const add = sample.filter((r) => !have.has(r.id));
      store.replaceAll([...store.list(), ...add]);
      setSource('browser');
      flash('', add.length ? `샘플 ${add.length}건을 넣었습니다(실제 KREAM 스냅샷 + 가상 고객·후보 가격).` : '샘플이 이미 들어 있습니다.');
      render();
    } catch (err) {
      flash('error', `샘플을 넣지 못했습니다: ${err.message}`);
      render();
    }
  });

  $('btn-export-json').addEventListener('click', () => {
    download(`twoflip-applications-${stamp()}.json`, JSON.stringify(records(), null, 2) + '\n', 'application/json');
    if (state.file && state.source === 'file') state.file.dirty = false;
    render();
  });
  $('btn-export-csv').addEventListener('click', () => download(`twoflip-applications-${stamp()}.csv`, toCsv(sortNewest(records()), (r) => stockSummary(r, stockOpts()).label), 'text/csv;charset=utf-8'));

  $('btn-clear').addEventListener('click', () => {
    if (!confirm('이 브라우저에 저장된 테스트 신청을 모두 지울까요? 되돌릴 수 없습니다.')) return;
    store.clear();
    flash('', '이 브라우저 데이터를 비웠습니다.');
    render();
  });
}

$('view-apps').addEventListener('click', () => setView('apps'));
$('view-items').addEventListener('click', () => setView('items'));
$('view-global').addEventListener('click', () => setView('global'));
// 머리 높이(좁은 화면 · 글자 크기마다 다름) — 붙는 안내 줄이 머리 바로 아래에 오게(15차 QA B-1)
const siteHead = document.querySelector('.site-header');
if (siteHead && 'ResizeObserver' in window) new ResizeObserver(() => document.documentElement.style.setProperty('--head-h', `${siteHead.offsetHeight}px`)).observe(siteHead);
initSettings();
initFilters();
initToolbar();
initGate();
render();
