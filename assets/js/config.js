// 배포 설정 — 백엔드(twoflip_backend)를 서버에 올리면 API_BASE_URL 한 줄만 바꾼다.
//
// ⚠ 이 파일은 공개 페이지와 같이 배포돼 누구나 읽는다. API 키·DB 접속 정보 같은 비밀값을 절대 넣지 않는다.
//   DB 연결은 백엔드 서버 안에서만 한다(docs/api-contract.md §보안).

import { resolveMode } from './mode.js';

// twoflip_backend(PHP) — wms.fivespace.kr/Testtwo 에 배포. 서버에 mod_rewrite 가 없어 /index.php/… 모양으로 부른다.
// 2026-10-14 외부 IP 배포 점검(tools/check-deploy.php) 전부 통과 후 연결. 비우면 「준비 중」(테스트 모드는 ?demo=1)
const API_BASE_URL = 'https://wms.fivespace.kr/Testtwo/index.php';

// 로컬 개발: 프론트(npm run dev, 4400) + 백엔드(twoflip_backend npm start, 4410)
const isLocal = ['localhost', '127.0.0.1'].includes(globalThis.location?.hostname);
const LOCAL_API = 'http://localhost:4410';
const apiBaseUrl = isLocal ? LOCAL_API : API_BASE_URL;

const DEMO_SESSION_KEY = 'twoflip.demo';
function sessionGet() { try { return globalThis.sessionStorage?.getItem(DEMO_SESSION_KEY) ?? null; } catch { return null; } }
function sessionSet(v) { try { if (v === '1') globalThis.sessionStorage?.setItem(DEMO_SESSION_KEY, '1'); else globalThis.sessionStorage?.removeItem(DEMO_SESSION_KEY); } catch { /* 저장 불가 — 이번 페이지만 */ } }

const m = resolveMode({ search: globalThis.location?.search || '', sessionFlag: sessionGet(), apiBaseUrl });
if (m.demoFlag) sessionSet(m.demoFlag);

// 결정 대기(18차 D) — 재영 결정 후 해요체 한 문장씩 채운다. 비어 있으면 화면에 아무것도 안 나온다(pending.js).
//   contact  문의 창구        → 첫 페이지 완료 카드 아래 · 바로 구매 요청 창 안내
//   fee      수수료 안내      → 바로 구매 요청 창 안내
//   payment  결제 시점        → 완료 카드 아래 · 요청 창 안내
//   notFound 「못 찾으면」 안내 → 완료 카드 아래
//   faq      소개 「자주 묻는 질문」 끝에 붙일 { q, a } 목록(예: { q: '수수료는 얼마예요?', a: '…' })
export const PENDING = {
  contact: '',
  fee: '',
  payment: '',
  notFound: '',
  faq: [],
};

// 해외 고객 신청(global.html) — 백엔드에 POST /global/applications 와 저장 표가 올라간 뒤에만 true 로 바꾼다.
// false 인 동안 운영 화면은 「Opening soon」 만 보이고 신청을 받지 않는다(테스트 모드 ?demo=1 에서는 열린다).
// 12-31 켬 — 백엔드(twoflip_backend #22)가 올라갔다. 아직 밖에 알리지 않은 상태에서 실제 DB 로 QA 하려는 것(global.html 은 검색 제외 그대로).
// 서버에 저장 표가 없으면 제출이 503 으로 돌아오고 화면은 「Global requests are not open yet.」 을 보인다. 다시 닫으려면 false 로.
const GLOBAL_OPEN = true;

export const CONFIG = {
  apiBaseUrl,
  isLocal,
  mode: m.mode, // 'api' | 'demo' | 'closed'
  globalOpen: m.mode === 'demo' || (GLOBAL_OPEN && m.mode === 'api'),
};
