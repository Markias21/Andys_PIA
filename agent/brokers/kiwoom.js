/**
 * 키움증권 REST API. 지금은 조회만 한다.
 *
 * 앱키에는 '조회 전용' 권한이 따로 없어, 키가 있으면 주문도 할 수 있다.
 * 그래서 부를 수 있는 API 를 아래 READS 로 한정하고 주문 API 는 넣지 않는다.
 *
 * 명세: https://openapi.kiwoom.com (주소와 확인한 날짜는 ARCHITECTURE.md 4장)
 */

import { addDays } from "../../public/core/dates.js";
import { ZERO, abs, dec, isZero, sum } from "../../public/core/decimal.js";

const HOST = "https://api.kiwoom.com";
const TIMEOUT_MS = 10_000;
const CALL_INTERVAL_MS = 1_100; // 계좌 조회는 초당 1회로 제한되는 것이 있다 (2026-11-12 공지)
const MAX_PAGES = 20;

const DOMESTIC = "/api/dostk/acnt";
const US = "/api/us/acnt";
const READS = {
  accountNumber: { path: DOMESTIC, id: "ka00001", body: {} },
  deposit: { path: DOMESTIC, id: "kt00001", body: { qry_tp: "3" } }, // 3: 추정조회. 결제 후 예수금이 추정값이다
  stocks: { path: DOMESTIC, id: "kt00018", body: { qry_tp: "1", dmst_stex_tp: "KRX" } },
  gold: { path: DOMESTIC, id: "kt50020", body: {} },
  usStocks: { path: US, id: "ust21070", body: { stex_tp: "", stk_cd: "" } },
  usDeposit: { path: US, id: "ust21160", body: {} },
};
const US_GAINS = { path: US, id: "ust21530", body: { fc_krw_tp: "1" }, isEmptyAllowed: true }; // 1: 원화
const US_GAINS_DAYS = 150; // 한 번에 조회할 수 있는 기간은 6개월까지다

/** 거래내역. 금현물 계좌만 API 와 항목 이름이 다르다. */
const LEDGER = {
  path: DOMESTIC,
  id: "kt00015",
  body: { stk_cd: "", crnc_cd: "", gds_tp: "0", frgn_stex_code: "", dmst_stex_tp: "%", qry_sort_tp: "2" },
  list: "trst_ovrl_trde_prps_array",
  isEmptyAllowed: true,
  fields: { date: "trde_dt", number: "trde_no", quantity: "trde_qty_jwa_cnt", amount: "trde_amt" },
};
const GOLD_LEDGER = {
  path: DOMESTIC,
  id: "kt50032",
  body: { stk_cd: "" },
  list: "gold_trde_hist",
  isEmptyAllowed: true,
  fields: { date: "deal_dt", number: "deal_no", quantity: "deal_qty", amount: "deal_amt" },
};
const ALL_FLOWS = "0";
const NO_DATA = /(자료가|내역이)\s*없습니다/; // 거래가 없는 기간을 물으면 오류(501724, 571758)로 답한다
const FLOWS = { buy: "4", sell: "5", in: "6", out: "7" }; // 조회 구분(tp)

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

  /**
   * 이어지는 페이지까지 모두 읽는다. 일부만 읽은 잔고로 계산하면 안 되기 때문이다.
   * isEmptyAllowed 면 자료가 없다는 답을 빈 목록으로 본다. 잔고에는 쓰지 않는다.
   */
  async function read({ path, id, body, isEmptyAllowed = false }) {
    const pages = [];
    let next = {};
    do {
      if (pages.length === MAX_PAGES) throw new Error("내용이 너무 길어 끝까지 읽지 못했습니다.");
      await wait(CALL_INTERVAL_MS);
      const answer = await post(request, path, id, body, { authorization: `Bearer ${token}`, ...next }).catch(
        (failure) => {
          if (isEmptyAllowed && pages.length === 0 && NO_DATA.test(failure.message)) return null;
          throw failure;
        },
      );
      if (answer === null) return [];
      const { payload: page, headers } = answer;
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
          symbol: codeOf(row.stk_cd),
          quantity: numberOf(row.rmnd_qty),
          price: priceOf(row.cur_prc),
          averageCost: costOf(row.pur_pric),
        })),
      );
    },

    /** 원화 예수금. settled 는 이미 체결된 매매의 결제(D+2)까지 반영한 금액이다. */
    async getDeposit() {
      const [page] = await read(READS.deposit);
      const deposit = { today: numberOf(page.entr), settled: numberOf(page.d2_entra) };
      // 결제할 매매로 설명되지 않는 0 은 돈이 없는 것이 아니라 값을 받지 못한 것이다.
      const settling = [page.d1_slby_exct_amt, page.d2_slby_exct_amt].map((text) => optionalNumber(text) ?? ZERO);
      const expected = sum([deposit.today, ...settling]);
      if (isZero(deposit.settled) && !isZero(expected)) {
        throw new Error("키움이 준 원화 예수금이 서로 맞지 않아 잔고를 반영하지 않았습니다.");
      }
      return deposit;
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
            averageCost: costOf(row.frgn_stk_book_uv_krw),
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
            averageCost: costOf(row.avg_prc),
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

    /**
     * 기간 안의 거래내역. 응답만으로는 입금과 출금을 확실히 가릴 수 없어, 구분마다 따로 물어 표시를 붙인다.
     * 어느 구분에도 없는 거래(환전, 입출고 등)는 other 다.
     * date 는 결제일이고, tradedOn 은 매매가 체결된 날이다.
     * @param {string} kind 계좌 종류
     * @param {string} from "2026-01-01" 형식. to 도 같다.
     */
    async getTransactions(kind, from, to) {
      const { list, fields, ...api } = kind === "gold" ? GOLD_LEDGER : LEDGER;
      const readFlow = async (tp) => {
        const body = { ...api.body, strt_dt: compactDate(from), end_dt: compactDate(to), tp };
        return (await read({ ...api, body })).flatMap((page) => listOf(page, list));
      };
      const keyOf = (row) => [row[fields.date], row[fields.number], row.rmrk_nm].join("|");

      const rows = await readFlow(ALL_FLOWS);
      if (rows.length === 0) return [];
      const flows = new Map();
      for (const [flow, tp] of Object.entries(FLOWS)) {
        for (const row of await readFlow(tp)) flows.set(keyOf(row), flow);
      }
      return rows.map((row) => {
        const currency = String(row.crnc_cd ?? "").trim() || "KRW";
        const [settled, traded] =
          currency === "KRW" ? [row.exct_amt, row[fields.amount]] : [row.fc_exct_amt, row.fc_trde_amt];
        const quantity = optionalNumber(row[fields.quantity]);
        const flow = flows.get(keyOf(row)) ?? "other";
        const isTrade = flow === "buy" || flow === "sell";
        return {
          date: dashedDate(row[fields.date]),
          number: String(row[fields.number]).trim(),
          tradedOn: isTrade && row.cntr_dt?.trim() ? dashedDate(row.cntr_dt.trim()) : null,
          flow,
          remark: String(row.rmrk_nm).trim(),
          name: String(row.stk_nm ?? "").trim(),
          symbol: codeOf(row.stk_cd ?? ""),
          currency,
          quantity: quantity === null || isZero(quantity) ? null : quantity,
          amount: amountOf(settled, traded),
        };
      });
    },

    /**
     * 기간 안에 판 미국 주식의 손익. 매수와 매도 때의 환율과 수수료를 반영한 원화 금액이다.
     * date 는 증권사가 준 매도일자이고, 체결일인지 결제일인지는 명세에 없다.
     */
    async getOverseasGains(from, to) {
      const pages = [];
      for (let start = from; start <= to; start = addDays(start, US_GAINS_DAYS)) {
        const last = addDays(start, US_GAINS_DAYS - 1);
        const end = last < to ? last : to;
        const body = { ...US_GAINS.body, strt_dt: compactDate(start), end_dt: compactDate(end) };
        pages.push(...(await read({ ...US_GAINS, body })));
      }
      return pages.flatMap((page) =>
        listOf(page, "result_list").map((row) => ({
          date: dashedDate(String(row.sell_dt).trim()),
          symbol: String(row.stk_cd).trim(),
          amount: numberOf(row.pl_amt),
        })),
      );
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
  if (!Array.isArray(page[key])) throw new Error(`키움 응답에 목록(${key})이 없습니다.`);
  return page[key];
}

/** "-00000000003201" 처럼 0 으로 채운 숫자. 비어 있거나 숫자가 아니면 멈춘다. */
function numberOf(text) {
  if (typeof text !== "string" || !/^[+-]?\d+(\.\d+)?$/.test(text.trim())) {
    throw new Error("키움 응답에 숫자가 아닌 값이 있습니다.");
  }
  return dec(text.trim().replace(/^\+/, ""));
}

/** 거래내역에는 해당하지 않는 칸이 비어 있고 "56,900" 처럼 쉼표가 들어간 숫자가 있다. */
function optionalNumber(text) {
  const plain = String(text ?? "").trim().replaceAll(",", "");
  return plain === "" ? null : numberOf(plain);
}

/** 원화 매입단가. 세금 계산에만 쓰므로 없으면 멈추지 않고 모르는 값(null)으로 둔다. */
function costOf(text) {
  const cost = optionalNumber(text);
  return cost === null || isZero(cost) ? null : cost;
}

/** 수수료와 세금까지 반영한 정산금액. 아직 정산되지 않아 0 이면 거래금액을 쓴다. */
function amountOf(settled, traded) {
  const amount = [settled, traded].map(optionalNumber).find((value) => value !== null && !isZero(value));
  return amount === undefined ? ZERO : abs(amount);
}

/** 종목코드 앞에 붙은 상품 구분(A 주식, J ELW, Q ETN)을 뗀다. */
function codeOf(text) {
  return String(text).trim().replace(/^[AJQ](?=[0-9A-Z]{6}$)/, "");
}

/** "2026-12-26" → "20261226" */
function compactDate(date) {
  return date.replaceAll("-", "");
}

function dashedDate(text) {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (!match) throw new Error("키움 응답에 날짜가 아닌 값이 있습니다.");
  return match.slice(1).join("-");
}

/** 현재가의 부호는 전일 대비 등락을 뜻할 뿐이므로 뗀다. */
function priceOf(text) {
  return abs(numberOf(text));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
