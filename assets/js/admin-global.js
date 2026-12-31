// 관리자 「해외 신청」 — 해외 고객 신청(오더 1 : 상품 줄 N) 목록 · 줄 상태 · 구매처와 가격 · 방문 증빙 확인.
// 서버(DB)에서만 본다. 화면 값 · 검증은 global-admin-view.js(순수), 여기는 DOM 만. 외부 문자열은 textContent 로만 넣는다(h 가 그렇게 한다).
// 방문 증빙(항공권 · 예약 확인서)은 이 화면에 올리지 않는다 — 이메일로 받아 확인하고 「확인함」만 누른다(시각만 남는다).

import {
  LINE_STATUSES, ORDER_STATUSES, orderStatusLabel, deliveryLabel, countsText, visitText,
  linePatch, adminMemoError, filterOrders, isOpenOrder, safeHttpUrl, instagramUrl, mailtoUrl, globalNotes, customerLink, ADMIN_GLOBAL_LIMITS,
} from './global-admin-view.js';
import { formatKst } from './admin-view.js';
import { formatWon } from './preview-view.js';

const LINE_FIELDS = [
  { key: 'source', label: '구매처', placeholder: '예: 남대문 ○○상가, 공식몰', max: ADMIN_GLOBAL_LIMITS.source },
  { key: 'costPrice', label: '사입가(원) · 관리자만', placeholder: '예: 12000', mode: 'numeric' },
  { key: 'quotePrice', label: '고객에게 알릴 가격(원)', placeholder: '예: 18000', mode: 'numeric' },
  { key: 'note', label: '줄 메모 · 관리자만', placeholder: '예: 재고 3, 1/5 재입고', max: ADMIN_GLOBAL_LIMITS.note, wide: true },
];

export function createGlobalView({ root, h, ext, getApi, onFail, onNotice = () => {}, onRender = () => {} }) {
  // unavailable — 서버에 표가 아직 없을 때(503). 오류가 아니라 안내로 보인다
  // draft — 저장하지 않은 글(줄 칸 · 운영자 메모). 줄 상태를 바꾸거나 새로고침해 화면을 다시 그려도 치던 글이 사라지지 않게
  const st = { orders: [], loaded: false, loading: false, err: '', unavailable: false, open: new Set(), status: 'open', q: '', savedFor: null, draft: new Map() };
  const keep = (el, key) => { el.addEventListener('input', () => st.draft.set(key, el.value)); return el; };

  const replace = (order) => { st.orders = st.orders.map((x) => (x.id === order.id ? order : x)); };

  async function load() {
    st.loading = true;
    render();
    const r = await getApi().listGlobalOrders();
    st.loading = false;
    if (!r.ok) {
      if (r.error.kind === 'auth') { onFail(r); return; }
      st.unavailable = r.error.code === 'global_unavailable';
      st.err = st.unavailable ? '서버에 해외 신청 표가 아직 없습니다. 표를 만든 뒤에 목록이 보입니다.' : `해외 신청을 불러오지 못했습니다: ${r.error.message}`;
    } else {
      st.orders = r.data.orders || [];
      st.loaded = true;
      st.err = '';
      st.unavailable = false;
    }
    render();
  }

  // 고치기 한 번 — 성공하면 돌아온 오더로 바꿔 끼우고 안내 줄에 결과를 적는다
  async function call(promise, okText) {
    const r = await promise;
    if (!r.ok) {
      if (r.error.kind === 'auth') { onFail(r); return null; }
      const fields = r.error.fields ? Object.values(r.error.fields).join(' ') : '';
      onNotice('error', `저장하지 못했습니다: ${fields || r.error.message}`);
      render();
      return null;
    }
    if (r.data && r.data.order) replace(r.data.order);
    onNotice('', okText || '');
    render();
    return r;
  }

  // ── 상품 줄 ──────────────────────────────────────────
  function lineRow(o, it) {
    const url = safeHttpUrl(it.productUrl);
    const statusSel = h('select', {
      class: 'status-sel g-line-status', 'data-status': it.status, 'aria-label': `${it.lineNo}번 줄 상태`,
      onchange: (e) => call(getApi().patchGlobalItem(it.id, { status: e.target.value }), globalNotes.lineStatus(o, it, e.target.value)),
    }, ...LINE_STATUSES.map((s) => h('option', { value: s.key, selected: s.key === it.status }, s.label)));

    const inputs = {};
    const errs = {};
    const grid = h('div', { class: 'item-form-grid' }, ...LINE_FIELDS.map((f) => {
      const dk = `i${it.id}:${f.key}`;
      const cur = st.draft.has(dk) ? st.draft.get(dk) : it[f.key];
      inputs[f.key] = keep(h('input', { type: 'text', value: cur == null || cur === '' ? null : String(cur), placeholder: f.placeholder, inputmode: f.mode || null, maxlength: f.max || 12, 'aria-label': `${it.lineNo}번 줄 ${f.label}` }), dk);
      errs[f.key] = h('span', { class: 'field-msg', 'data-kind': 'error' });
      return h('label', { class: f.wide ? 'wide' : null }, f.label, inputs[f.key], errs[f.key]);
    }));
    const save = h('button', {
      type: 'button', class: 'btn-sm primary', text: '저장',
      onclick: () => {
        const v = linePatch(it, Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value])));
        for (const [k, el] of Object.entries(errs)) el.textContent = v.errors[k] || '';
        if (!v.ok) { onNotice('error', globalNotes.lineInvalid(o, it)); return; } // 앞선 「저장했습니다」가 위에 남지 않게(1차 QA). 다시 그리지 않는다 — 칸 아래 사유가 지워진다
        const clear = () => { for (const f of LINE_FIELDS) st.draft.delete(`i${it.id}:${f.key}`); };
        if (!v.changed) { clear(); onNotice('', globalNotes.lineNoChange(o, it)); render(); return; }
        call(getApi().patchGlobalItem(it.id, v.value), globalNotes.lineSaved(o, it)).then((r) => {
          if (!r) return;
          clear();
          // 저장 안내는 그 줄의 저장 버튼 옆에 잠깐
          st.savedFor = it.id;
          render();
          setTimeout(() => { if (st.savedFor === it.id) { st.savedFor = null; for (const m of root.querySelectorAll('.saved-msg')) m.textContent = ''; } }, 2500);
        });
      },
    });

    const priceLine = [it.costPrice != null ? `사입 ${formatWon(it.costPrice)}` : '', it.quotePrice != null ? `알릴 가격 ${formatWon(it.quotePrice)}` : ''].filter(Boolean).join(' · ');
    return h('li', { class: 'g-line', 'data-status': it.status },
      h('div', { class: 'g-line-head' },
        h('div', { class: 'g-line-prod' },
          h('div', { class: 'cell-k' }, `${it.lineNo}번 줄`),
          h('div', { class: 'cell-v g-product' }, url ? ext(url, it.product) : it.product),
          h('div', { class: 'cell-s' }, `옵션 ${it.option} · ${it.quantity}개${it.budget ? ` · 희망가 ${it.budget}` : ''}`),
          priceLine ? h('div', { class: 'sub', text: priceLine }) : null),
        statusSel),
      grid,
      h('div', { class: 'row-actions' },
        h('span', { class: 'field-msg saved-msg', 'data-kind': 'ok', role: 'status', text: st.savedFor === it.id ? '저장했습니다' : '' }), save));
  }

  // ── 오더 카드 ────────────────────────────────────────
  function card(o) {
    const visit = visitText(o);
    const summary = h('summary', {},
      h('div', { class: 'sum-prod' },
        h('div', { class: 'cell-k clip' }, o.country, h('span', { class: 'mono rid', text: ` ${o.id}` })),
        h('div', { class: 'cell-v clip', text: o.name }),
        h('div', { class: 'cell-s clip' }, `${deliveryLabel(o.delivery)}${visit ? ` · ${visit}` : ''}`)),
      h('div', { class: 'g-sum-count' },
        h('div', { class: 'cell-k', text: formatKst(o.receivedAt) }),
        h('div', { class: 'cell-s', text: countsText(o.counts) })),
      // 꼬리표는 잘리는 줄 밖에 둔다 — 375 에서 방문 일정이 길면 「증빙 미확인」이 잘려 안 보였다(1차 QA)
      h('div', { class: 'g-sum-tags' },
        o.delivery === 'pickup' ? h('span', { class: o.proofCheckedAt ? 'tag ok-tag' : 'tag warn', text: o.proofCheckedAt ? '증빙 확인' : '증빙 미확인' }) : null,
        h('span', { class: 'tag g-order-status', 'data-status': o.status, text: orderStatusLabel(o.status) })));

    const det = h('details', { class: 'app-card global-card', 'data-id': o.id, open: st.open.has(o.id) }, summary, detail(o));
    det.addEventListener('toggle', () => { if (det.open) st.open.add(o.id); else st.open.delete(o.id); });
    return det;
  }

  function detail(o) {
    const mail = mailtoUrl(o.email);
    const insta = instagramUrl(o.instagram);
    const who = h('dl', { class: 'g-who' },
      h('dt', { text: '이름' }), h('dd', { text: o.name }),
      h('dt', { text: '이메일' }), h('dd', {}, mail ? h('a', { href: mail }, o.email) : o.email),
      h('dt', { text: '인스타그램' }), h('dd', {}, insta ? ext(insta, `@${o.instagram}`) : (o.instagram || '—')),
      h('dt', { text: '국가' }), h('dd', { text: o.country }),
      h('dt', { text: '받는 방법' }), h('dd', { text: deliveryLabel(o.delivery) }),
      o.delivery === 'pickup' ? [h('dt', { text: '방문 일정' }), h('dd', { text: visitText(o) })] : null,
      h('dt', { text: '고객 메모' }), h('dd', { class: 'g-memo', text: o.memo || '—' }));

    // 방문 증빙 — 파일은 이메일로 받는다. 여기에는 「확인함」과 그 시각만
    const proof = o.delivery === 'pickup' ? h('div', { class: 'g-proof' },
      h('p', { class: 'muted' }, o.proofCheckedAt ? `방문 증빙 확인함 · ${formatKst(o.proofCheckedAt)}` : '방문 증빙(항공권 · 예약 확인서)을 이메일로 받아 이름과 날짜를 확인한 뒤 누르세요. 파일은 여기에 올리지 않습니다.'),
      h('button', {
        type: 'button', class: o.proofCheckedAt ? 'btn-sm' : 'btn-sm primary', text: o.proofCheckedAt ? '확인 표시 지우기' : '증빙 확인함',
        onclick: () => { const on = !o.proofCheckedAt; call(getApi().patchGlobalOrder(o.id, { proofChecked: on }), globalNotes.proof(o, on)); },
      })) : null;

    // 고객 확인 링크(3단계) — 메일에 붙여 보낸다. 고객은 이 링크로 줄별 상태 · 알린 가격을 보고 살지 말지 답한다
    const linkUrl = customerLink(o, location.href);
    const link = h('div', { class: 'g-link' },
      h('p', { class: 'muted' }, linkUrl ? '고객 확인 링크 — 메일에 붙여 보내세요. 고객이 줄별 상태와 「알릴 가격」을 보고, 「구할 수 있음」 줄에 살지 말지 답합니다.' : '고객 확인 링크를 아직 만들 수 없습니다(서버 설정 전). 고객은 접수번호와 이메일로 조회합니다.'),
      linkUrl ? h('input', { type: 'text', readonly: 'readonly', class: 'g-link-url', value: linkUrl, 'aria-label': '고객 확인 링크', onfocus: (e) => e.currentTarget.select() }) : null,
      linkUrl ? h('button', {
        type: 'button', class: 'btn-sm', text: '링크 복사',
        onclick: async () => {
          let ok = false;
          try { await navigator.clipboard.writeText(linkUrl); ok = true; } catch { /* 권한 없음 */ }
          onNotice(ok ? '' : 'error', ok ? globalNotes.linkCopied(o) : globalNotes.linkCopyFailed(o));
        },
      }) : null);

    const mk = `o${o.id}:adminMemo`;
    const memo = keep(h('textarea', { rows: '2', maxlength: String(ADMIN_GLOBAL_LIMITS.adminMemo), 'aria-label': '운영자 메모', placeholder: '운영자 메모 · 고객에게 보이지 않습니다' }), mk);
    memo.value = st.draft.has(mk) ? st.draft.get(mk) : (o.adminMemo || '');
    const memoErr = h('span', { class: 'field-msg', 'data-kind': 'error' });
    const memoSave = h('button', {
      type: 'button', class: 'btn-sm', text: '메모 저장',
      onclick: () => {
        memoErr.textContent = adminMemoError(memo.value);
        if (memoErr.textContent) return;
        if (memo.value.trim() === (o.adminMemo || '')) { st.draft.delete(mk); return; }
        call(getApi().patchGlobalOrder(o.id, { adminMemo: memo.value.trim() }), globalNotes.memoSaved(o)).then((r) => { if (r) { st.draft.delete(mk); render(); } });
      },
    });

    const del = h('button', {
      type: 'button', class: 'btn-sm danger', text: '이 신청 삭제',
      onclick: async () => {
        if (!confirm(`해외 신청 ${o.id} 을(를) 지울까요? 상품 줄 ${(o.items || []).length}개도 같이 지워지고 되돌릴 수 없습니다.`)) return;
        const r = await getApi().deleteGlobalOrder(o.id);
        if (!r.ok) { if (r.error.kind === 'auth') { onFail(r); return; } onNotice('error', `지우지 못했습니다: ${r.error.message}`); render(); return; }
        st.orders = st.orders.filter((x) => x.id !== o.id);
        st.open.delete(o.id);
        onNotice('', globalNotes.removed(o));
        render();
      },
    });

    return h('div', { class: 'detail' },
      h('div', { class: 'panel full' }, h('h3', {}, h('span', { class: 'n', text: '01' }), `상품 줄 ${(o.items || []).length}개`),
        h('ol', { class: 'g-lines' }, ...(o.items || []).map((it) => lineRow(o, it)))),
      h('div', { class: 'panel' }, h('h3', {}, h('span', { class: 'n', text: '02' }), '신청자'), who, proof, link),
      h('div', { class: 'panel' }, h('h3', {}, h('span', { class: 'n', text: '03' }), '운영자 메모'),
        h('div', { class: 'g-memo-box' }, memo, memoErr),
        h('div', { class: 'row-actions' }, memoSave),
        h('p', { class: 'muted', style: 'margin-top:10px', text: `접수 ${formatKst(o.receivedAt)} · 마지막 변경 ${formatKst(o.updatedAt)}` }),
        h('div', { class: 'row-actions', style: 'margin-top:10px' }, del)));
  }

  function render() {
    const shown = filterOrders(st.orders, { status: st.status, q: st.q });
    const head = h('div', { class: 'items-head' },
      h('p', { class: 'src-note', 'data-kind': st.err && !st.unavailable ? 'error' : null,
        text: st.loading ? '불러오는 중…' : st.err || `해외 신청 ${st.orders.length}건 중 ${shown.length}건 — 오더 상태는 상품 줄의 상태에서 계산됩니다.` }),
      h('button', { type: 'button', class: 'btn-sm', text: '새로고침', disabled: st.loading ? true : null, onclick: () => load() }));

    const statusSel = h('select', { 'aria-label': '오더 상태로 거르기', onchange: (e) => { st.status = e.target.value; render(); } },
      h('option', { value: 'open', selected: st.status === 'open' }, '진행 중'),
      h('option', { value: 'all', selected: st.status === 'all' }, '전체'),
      ...ORDER_STATUSES.map((s) => h('option', { value: s.key, selected: st.status === s.key }, s.label)));
    const search = h('input', { type: 'search', placeholder: '접수번호 · 이름 · 이메일 · 국가 · 상품 검색', 'aria-label': '해외 신청 검색', value: st.q || null });
    // 글자를 칠 때마다 통째로 다시 그리면 초점이 사라진다 — 목록만 바꾼다
    const list = h('div', { class: 'app-list' });
    const fill = () => {
      const rows = filterOrders(st.orders, { status: st.status, q: st.q });
      list.replaceChildren(...(rows.length ? rows.map(card) : [h('div', { class: 'empty' }, h('p', { text: !st.loaded ? '' : st.orders.length ? '조건에 맞는 해외 신청이 없습니다.' : '아직 해외 신청이 없습니다.' }))]));
    };
    search.addEventListener('input', () => { st.q = search.value; fill(); });
    fill();
    root.replaceChildren(head, h('section', { class: 'filters g-filters' }, statusSel, search), list);
    onRender();
  }

  return {
    preload() { if (!st.loaded && !st.loading) load(); },
    refresh() { if (!st.loading) load(); },
    show() { if (!st.loaded && !st.loading) load(); else render(); },
    reset() { st.orders = []; st.loaded = false; st.err = ''; st.unavailable = false; st.open.clear(); st.draft.clear(); st.q = ''; st.status = 'open'; root.replaceChildren(); },
    // 탭 숫자 — 진행 중인 오더 수(불러오기 전 · 표가 없을 때는 null)
    count: () => (st.loaded ? st.orders.filter(isOpenOrder).length : null),
  };
}
