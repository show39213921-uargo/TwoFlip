// 신청 API 클라이언트. 페이지는 DB 를 모른다 — 엔드포인트에 JSON 을 보내고, 저장은 API 쪽이 DB 에 연결해 한다.
// 계약은 docs/api-contract.md. 결과는 던지지 않고 { ok, data } | { ok:false, error:{ kind, status?, message } } 로 돌려준다.
//
// kind: config(엔드포인트 미설정) · network · timeout · http(4xx/5xx) · invalid_response(성공인데 id 없음)
// 성공 응답에 id 가 없으면 「접수됐다」고 말하지 않는다 — 저장 여부를 모르는 채 고객에게 완료를 보이면 안 된다.

const DEFAULT_TIMEOUT_MS = 10000;

// 요청 한 번 — 신청 API 와 관리자 API(admin-api.js)가 같이 쓴다. extraHeaders 는 매 요청에 붙는다(관리자 접속 키 등).
export function createRequester({ baseUrl, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, extraHeaders = {} } = {}) {
  const base = String(baseUrl || '').replace(/\/+$/, '');

  // opts.cache — fetch 의 cache(예: 'reload' = 브라우저 캐시를 건너뛰고 새로 받기)
  return async function request(method, path, body, opts = {}) {
    if (!base) return fail('config', '신청 서버 주소가 아직 설정되지 않았습니다.');

    // FormData(파일 첨부)는 그대로 보낸다 — Content-Type 은 브라우저가 경계값과 같이 붙인다
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || timeoutMs);
    let res;
    try {
      res = await fetchImpl(base + path, {
        method,
        headers: { ...(body === undefined || isForm ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' }), ...extraHeaders },
        body: body === undefined ? undefined : (isForm ? body : JSON.stringify(body)),
        signal: ctrl.signal,
        ...(opts.cache ? { cache: opts.cache } : {}),
      });
    } catch (e) {
      if (e && e.name === 'AbortError') return fail('timeout', '서버 응답이 늦습니다. 잠시 후 다시 시도해 주세요.');
      return fail('network', '서버에 연결하지 못했습니다. 네트워크를 확인해 주세요.');
    } finally {
      clearTimeout(timer);
    }

    let data = null;
    try { data = await res.json(); } catch { data = null; }

    if (!res.ok) {
      const err = data && data.error;
      const r = fail('http', (err && err.message) || `요청이 처리되지 않았습니다. (HTTP ${res.status})`, res.status);
      if (err && err.code) r.error.code = err.code;
      if (err && err.fields) r.error.fields = err.fields;
      return r;
    }
    return { ok: true, data };
  };
}

export function createApiClient({ baseUrl, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const request = createRequester({ baseUrl, fetchImpl, timeoutMs });

  async function submitApplication(payload) {
    const r = await request('POST', '/applications', payload);
    if (r.ok && !(r.data && r.data.id)) return fail('invalid_response', '접수 확인 응답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.');
    return r;
  }

  // KREAM 상품 미리보기 — 실패해도 신청은 막지 않는다(화면이 안내만 한다).
  function preview(kreamUrl) {
    return request('GET', '/kream/preview?url=' + encodeURIComponent(String(kreamUrl || '')));
  }

  function health() {
    return request('GET', '/health');
  }

  // 바로 구매(확보 상품) — 공개 목록 · 구매 요청(상품·사이즈는 서버가 상품 것으로 고정)
  // 서버가 목록을 60초 캐시하게 한다(backend · 9차 QA B-1). fresh 면 캐시를 건너뛴다 — 「예약 중이라 요청 못 함」 직후·다시 불러오기
  function items({ fresh = false } = {}) {
    return request('GET', '/items', undefined, fresh ? { cache: 'reload' } : {});
  }

  async function requestItem(id, payload) {
    const r = await request('POST', `/items/${encodeURIComponent(id)}/requests`, payload);
    if (r.ok && !(r.data && r.data.id)) return fail('invalid_response', '접수 확인 응답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.');
    return r;
  }

  // 최근 진행 사례(개편 A-3) — 운영자가 고른 것만, 공개용 칸만. 실패하면 화면은 구역을 숨긴다
  function cases() {
    return request('GET', '/cases');
  }

  // 진행 상황(4단계) — 확인 링크 토큰 · 접수번호 + 뒤 4자리 · 답(buy | pass). auth = { t } 또는 { id, last4 }
  // 확인 링크 토큰은 본문으로만 — API 주소(쿼리)에 실으면 웹서버 접속 로그에 남는다
  function status(t) {
    return request('POST', '/status/view', { t: String(t || '') });
  }
  function statusLookup(id, last4) {
    return request('POST', '/status/lookup', { id, last4 });
  }
  function statusReply(auth, answer) {
    return request('POST', '/status/reply', { ...auth, answer });
  }

  // 해외 고객 신청(global.html) — 상품 주소나 이름 · 옵션 · 수량 · 국가 · 이메일. 계약은 docs/api-contract.md 「해외 고객 신청」
  // 본문은 JSON 만 — 방문 증빙 파일은 보내지 않는다(12-31. 서버가 받지 않는다)
  async function submitGlobalApplication(payload) {
    const r = await request('POST', '/global/applications', payload);
    if (r.ok && !(r.data && r.data.id)) return fail('invalid_response', '접수 확인 응답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.');
    return r;
  }

  // 해외 신청 진행 상황(3단계) — 확인 링크 토큰 · 접수번호 + 이메일 · 줄별 답. auth = { t } 또는 { id, email }
  // answers = [{ lineNo, answer: 'buy' | 'pass' }]. 토큰은 본문으로만(주소에 실으면 접속 로그에 남는다)
  function globalStatus(t) {
    return request('POST', '/global/status/view', { t: String(t || '') });
  }
  function globalStatusLookup(id, email) {
    return request('POST', '/global/status/lookup', { id, email });
  }
  function globalStatusReply(auth, answers) {
    return request('POST', '/global/status/reply', { ...auth, answers });
  }

  return { submitApplication, submitGlobalApplication, globalStatus, globalStatusLookup, globalStatusReply, preview, health, items, requestItem, cases, status, statusLookup, statusReply };
}

function fail(kind, message, status) {
  const error = { kind, message };
  if (status !== undefined) error.status = status;
  return { ok: false, error };
}
