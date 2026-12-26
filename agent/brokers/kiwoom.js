/**
 * 키움증권 REST API. 지금은 조회만 한다.
 *
 * 앱키에는 '조회 전용' 권한이 따로 없어, 키가 있으면 주문도 할 수 있다.
 * 그래서 부를 수 있는 API 를 아래 READS 로 한정하고 주문 API 는 넣지 않는다.
 *
 * 명세: https://openapi.kiwoom.com (주소와 확인한 날짜는 ARCHITECTURE.md 4장)
 */

import { abs, dec } from "../../public/core/decimal.js";

const HOST = "https://api.kiwoom.com";
const TIMEOUT_MS = 10_000;
const CALL_INTERVAL_MS = 1_100; // 계좌 조회는 초당 1회로 제한되는 것이 있다 (2026-11-12 공지)
const MAX_PAGES = 20;

const DOMESTIC = "/api/dostk/acnt";
const US = "/api/us/acnt";
const READS = {
  accountNumber: { path: DOMESTIC, id: "ka00001", body: {} },
  deposit: { path: DOMESTIC, id: "kt00001", body: { qry_tp: "2" } },
  stocks: { path: DOMESTIC, id: "kt00018", body: { qry_tp: "1", dmst_stex_tp: "KRX" } },
  gold: { path: DOMESTIC, id: "kt50020", body: {} },
  usStocks: { path: US, id: "ust21070", body: { stex_tp: "", stk_cd: "" } },
  usDeposit: { path: US, id: "ust21160", body: {} },
};

/**
 * 토큰을 받아 계좌 하나에 연결한다. 다 쓰면 close() 로 토큰을 폐기한다.
 * @param {{appKey: string, secretKey: string}} keys
 */
export async function connect(keys, { request = fetch, wait = sleep } = {}) {
  const credentials = { appkey: keys.appKey, secretkey: keys.secretKey };
  const { payload } = await post(request, "/oauth2/token", "au10001", {
    grant_type: "client_credentials",
    ...credentials,
  });
  const token = payload.token;
  if (!token) throw new Error("키움이 접근토큰을 주지 않았습니다.");

  /** 이어지는 페이지까지 모두 읽는다. 일부만 읽은 잔고로 계산하면 안 되기 때문이다. */
  async function read({ path, id, body }) {
    const pages = [];
    let next = {};
    do {
      if (pages.length === MAX_PAGES) throw new Error("잔고가 너무 길어 끝까지 읽지 못했습니다.");
      await wait(CALL_INTERVAL_MS);
      const { payload: page, headers } = await post(request, path, id, body, {
        authorization: `Bearer ${token}`,
        ...next,
      });
      pages.push(page);
      next =
        headers.get("cont-yn") === "Y"
          ? { "cont-yn": "Y", "next-key": headers.get("next-key") ?? "" }
          : null;
    } while (next !== null);
    return pages;
  }

  const account = {
    /** 키움은 계좌번호 8자리 뒤에 분류용 2자리를 붙여 준다. 앞의 8자리만 쓴다. */
    async getAccountNumber() {
      const [page] = await read(READS.accountNumber);
      if (!/^\d{10}$/.test(page.acctNo)) throw new Error("키움이 준 계좌번호의 형식이 다릅니다.");
      return page.acctNo.slice(0, 8);
    },

    /** 국내 주식과 ETF. */
    async getStocks() {
      const pages = await read(READS.stocks);
      return pages.flatMap((page) =>
        listOf(page, "acnt_evlt_remn_indv_tot").map((row) => ({
          name: String(row.stk_nm).trim(),
          symbol: String(row.stk_cd).trim().replace(/^[AJQ](?=[0-9A-Z]{6}$)/, ""),
          quantity: numberOf(row.rmnd_qty),
          price: priceOf(row.cur_prc),
        })),
      );
    },

    /** 원화 예수금. settled 는 이미 체결된 매매의 결제(D+2)까지 반영한 금액이다. */
    async getDeposit() {
      const [page] = await read(READS.deposit);
      return { today: numberOf(page.entr), settled: numberOf(page.d2_entra) };
    },

    /** 미국 주식. 수량은 아직 결제되지 않은 매매까지 반영한 보유 수량이다. */
    async getUsStocks() {
      const pages = await read(READS.usStocks);
      return pages.flatMap((page) =>
        listOf(page, "result_list").map((row) => {
          if (row.crnc_code !== "USD") throw new Error("미국 주식 잔고에 달러가 아닌 종목이 있습니다.");
          return {
            name: String(row.frgn_stk_nm).trim(),
            symbol: String(row.stk_cd).trim(),
            quantity: numberOf(row.poss_qty),
            price: priceOf(row.now_pric),
          };
        }),
      );
    },

    /** 달러 예수금. settled 는 이미 체결된 매매의 결제(D+4)까지 반영한 금액이다. */
    async getUsDeposit() {
      const [page] = await read(READS.usDeposit);
      return { today: numberOf(page.d0_usd_fx_entr), settled: numberOf(page.d4_usd_fx_entr) };
    },

    /** 금현물 계좌의 잔고와 예수금. 수량 1 은 1g 이다. */
    async getGold() {
      const pages = await read(READS.gold);
      return {
        deposit: { today: numberOf(pages[0].tot_entr), settled: numberOf(pages[0].net_entr) },
        holdings: pages.flatMap((page) =>
          listOf(page, "gold_acnt_evlt_prst").map((row) => ({
            name: String(row.stk_nm).trim(),
            symbol: String(row.stk_cd).trim(),
            quantity: numberOf(row.real_qty),
            price: priceOf(row.cur_prc),
          })),
        ),
      };
    },

    /**
     * 계좌 종류에 맞는 잔고를 통화별로 모은다. 현금은 결제까지 반영한 금액이라 수량과 기준이 같다.
     * 미국 주식은 위탁종합에서만 거래할 수 있어 다른 계좌에는 묻지 않는다.
     * @param {string} kind public/core/accounts.js 의 계좌 종류
     */
    async getBalance(kind) {
      if (kind === "gold") {
        const { holdings, deposit } = await account.getGold();
        return [{ currency: "KRW", securities: holdings, cash: deposit.settled }];
      }
      const won = {
        currency: "KRW",
        securities: await account.getStocks(),
        cash: (await account.getDeposit()).settled,
      };
      if (kind !== "general") return [won];
      return [
        won,
        {
          currency: "USD",
          securities: await account.getUsStocks(),
          cash: (await account.getUsDeposit()).settled,
        },
      ];
    },

    async close() {
      await post(request, "/oauth2/revoke", "au10002", { ...credentials, token });
    },
  };
  return account;
}

/** 오류 문구에는 상태와 키움의 안내만 담는다. 요청 내용(키, 토큰)은 넣지 않는다. */
async function post(request, path, apiId, body, headers = {}) {
  let response;
  try {
    response = await request(`${HOST}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json;charset=UTF-8", "api-id": apiId, ...headers },
      body: JSON.stringify(body),
      redirect: "error", // 키가 다른 주소로 전달되지 않게 한다.
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new Error(`키움 서버에 연결하지 못했습니다. (${apiId})`);
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || payload === null || Number(payload.return_code) !== 0) {
    const reason = payload?.return_msg ?? "응답을 읽을 수 없습니다.";
    throw new Error(`키움 오류 (${apiId}, HTTP ${response.status}): ${reason}`);
  }
  return { payload, headers: response.headers };
}

/** 목록이 아예 없는 응답은 '보유 종목 없음' 과 다르다. 0 으로 여기지 않고 멈춘다. */
function listOf(page, key) {
  if (!Array.isArray(page[key])) throw new Error(`키움 응답에 잔고 목록(${key})이 없습니다.`);
  return page[key];
}

/** "-00000000003201" 처럼 0 으로 채운 숫자. 비어 있거나 숫자가 아니면 멈춘다. */
function numberOf(text) {
  if (typeof text !== "string" || !/^[+-]?\d+(\.\d+)?$/.test(text.trim())) {
    throw new Error("키움 응답에 숫자가 아닌 값이 있습니다.");
  }
  return dec(text.trim().replace(/^\+/, ""));
}

/** 현재가의 부호는 전일 대비 등락을 뜻할 뿐이므로 뗀다. */
function priceOf(text) {
  return abs(numberOf(text));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
