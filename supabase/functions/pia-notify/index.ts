/**
 * 휴대폰 알림 (Supabase Edge Function).
 *
 *   GET  (로그인한 사용자)   → { publicKey }  브라우저가 구독할 때 쓰는 공개 키
 *   POST (로그인한 사용자)   → { sent }       내 기기로 시험 알림을 보낸다
 *   POST (x-cron-secret)    → { sent }       오늘의 평가액을 남기고, 패시브 투자를 확인해 필요한 알림을 보낸다
 *
 * 예약 작업은 schema.sql 이 만든다. PC 실행기가 꺼져 있어도 저장된 잔고와 새로 받은 시세로 확인한다.
 * 예약 작업에는 로그인 토큰이 없으므로 --no-verify-jwt 로 배포하고, 누가 불렀는지는 여기서 확인한다.
 */

import { ratePerUnit } from "../../../public/core/currency.js";
import { koreanDate, lastMonth } from "../../../public/core/dates.js";
import { isZero } from "../../../public/core/decimal.js";
import { buildSnapshot, symbolsOf } from "../../../public/core/snapshot.js";
import { rankMonths } from "../../../public/core/ranking.js";
import { fetchQuotes, fetchRates, fetchWatchedFunds } from "../pia-quotes/market.js";
import { isGold } from "../pia-quotes/naver.js";
import { signedInUser } from "../pia-quotes/session.js";
import { insert, remove, rpc, select, update, upsert } from "./database.js";
import { noticeFor, rebuyNoticeFor } from "./notice.js";
import { GOLD_KEY, GOLD_URLS, bondExcess, deviationPct, goldExcess, historyFrom, premiumNoticeFor } from "./premium.js";
import { REFERENCES, YAHOO_HEADERS, chartUrl, combineGrowths, monthlyGrowths, parseChart } from "./rankData.js";
import { buildPush, createSigningKey, isPushEndpoint, publicKeyOf } from "./webpush.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const CONTACT = "https://github.com/Markias21/Andys_PIA"; // 푸시 서비스가 문제를 알릴 때 쓰는 주소
const PUSH_TIMEOUT_MS = 10_000;
const CHART_TIMEOUT_MS = 10_000;
const GONE = new Set([404, 410]); // 사용자가 알림을 끄거나 앱을 지워 없어진 구독
const TEST_MESSAGE = {
  title: "Andys PIA",
  body: "알림을 켰습니다. 리밸런싱이 필요하면 이렇게 알려 드립니다.",
  path: "investments",
};

type Row = any; // DB 에서 읽은 행

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const [settings] = await select("pia_notify_settings", { select: "*" });
    if (request.headers.has("x-cron-secret")) {
      if (request.headers.get("x-cron-secret") !== settings.cron_secret) return json(401, { message: "허용되지 않은 요청입니다." });
      return json(200, { sent: await checkAll(settings.signing_key) });
    }

    const user = await signedInUser(request.headers, Deno.env.get("SUPABASE_URL"));
    if (user === null) return json(401, { message: "로그인이 필요합니다." });

    const signingKey = settings.signing_key ?? (await prepare());
    if (request.method === "GET") return json(200, { publicKey: publicKeyOf(signingKey) });

    const devices = await select("pia_push_subscriptions", { select: "*", user_id: `eq.${user.id}` });
    const sent = await push(devices, TEST_MESSAGE, signingKey);
    return sent > 0 ? json(200, { sent }) : json(502, { message: "시험 알림을 보내지 못했습니다. 다시 시도해 주세요." });
  } catch (failure) {
    console.error(failure);
    return json(500, { message: "알림을 처리하지 못했습니다." });
  }
});

/** 처음 한 번만 서명 키를 만들고, 예약 작업이 부를 주소를 적는다. 동시에 불려도 먼저 저장한 키를 쓴다. */
async function prepare() {
  await update("pia_notify_settings", { signing_key: "is.null" }, {
    signing_key: await createSigningKey(),
    function_url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/pia-notify`,
  });
  const [settings] = await select("pia_notify_settings", { select: "signing_key" });
  return settings.signing_key;
}

/* ── 투자 확인 ──────────────────────────────────────────────── */

async function checkAll(signingKey: object) {
  // 순위를 정하지 못해도 평가액 기록과 다른 알림은 계속한다. 순위를 쓰는 투자는 주문안을 멈추고 그 사실을 알린다.
  const rankings = await loadRankings().catch((failure) => {
    console.error(failure);
    return [];
  });
  const accounts = await select("pia_accounts", { select: "*" });
  const devices = await select("pia_push_subscriptions", { select: "*" });
  let sent = 0;
  for (const userId of new Set<string>(accounts.map((account: Row) => account.user_id))) {
    const isOwn = (row: Row) => row.user_id === userId;
    try {
      sent += await checkUser(userId, accounts.filter(isOwn), devices.filter(isOwn), rankings, signingKey);
    } catch (failure) {
      // 한 사람의 문제로 나머지 사람의 알림까지 멈추지 않는다.
      console.error(failure);
    }
  }
  return sent;
}

/** 지난달 말의 순위. 아직 없으면 시세를 받아 정하고 적는다. 한 달에 한 번만 정하므로 그달에는 바뀌지 않는다. */
async function loadRankings() {
  const month = lastMonth(koreanDate(new Date()));
  const saved = await select("pia_rankings", { select: "month,leader,laggard,details", month: `eq.${month}` });
  if (saved.length > 0) return saved;

  const codes = Object.values(REFERENCES).flat();
  const growths = await Promise.all(codes.map(async (code) => [code, monthlyGrowths(parseChart(await loadChart(chartUrl(code))), month)] as const));
  const combined = combineGrowths(new Map(growths));
  const ranking = rankMonths(combined.months, combined.growths).at(-1);
  if (ranking?.month !== month) throw new Error("순위를 정할 만큼 시세가 쌓이지 않았습니다.");
  await insert("pia_rankings", [ranking]);
  return [ranking];
}

async function loadChart(url: string) {
  const response = await fetch(url, { headers: YAHOO_HEADERS, signal: AbortSignal.timeout(CHART_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`야후 시세를 받지 못했습니다. (${url}, ${response.status})`);
  return response.json();
}

async function checkUser(userId: string, accounts: Row[], devices: Row[], rankings: Row[], signingKey: object) {
  const investments = await select("pia_investments", {
    select: "id,name,kind,warning_pct::text,warning_above_pct::text,caution_pct::text,caution_above_pct::text,cash_limit_pct::text,rank_shift_pct::text,notified_reason,notified_rank",
    kind: "eq.passive",
    user_id: `eq.${userId}`,
  });
  const snapshot = await loadSnapshot(accounts, investments, rankings);
  // 추이를 남기지 못해도 알림은 보낸다.
  await recordToday(snapshot.accounts).catch(console.error);
  if (devices.length === 0) return 0;

  const lastNotices = new Map<number, any>(
    investments.map((row: Row) => [row.id, { reason: row.notified_reason, rank: row.notified_rank }]),
  );
  let sent = 0;
  for (const investment of snapshot.investments) {
    const notified = lastNotices.get(investment.id);
    const { reason, rank, message } = noticeFor(investment, notified);
    const delivered = message === null ? 0 : await push(devices, message, signingKey);
    // 한 기기에도 보내지 못했으면 적지 않는다. 다음 확인 때 다시 보낸다.
    if ((reason !== notified.reason || rank !== notified.rank) && (message === null || delivered > 0)) {
      await update("pia_investments", { id: `eq.${investment.id}` }, { notified_reason: reason, notified_rank: rank });
    }
    sent += delivered;
  }
  sent += await remindRebuys(snapshot.tax.rebuys, devices, signingKey);
  // 웃돈은 참고용이다. 확인하지 못해도 이미 보낸 알림은 그대로 둔다.
  return sent + (await remindPremiums(userId, snapshot.investments, devices, signingKey).catch((failure) => (console.error(failure), 0)));
}

/** 금과 국내 채권 ETF 가 평소보다 비싸거나 싸지면 알린다. 팔아서 더는 없는 종목도, 비싸다고 알렸다면 돌아올 때까지 지켜본다. */
async function remindPremiums(userId: string, investments: Row[], devices: Row[], signingKey: object) {
  const notices = await select("pia_premium_notices", { select: "key,side", user_id: `eq.${userId}` });
  const held = investments
    .flatMap(({ classes }) => classes.flatMap(({ holdings }: Row) => holdings))
    .filter(({ symbol, quantity }: Row) => symbol !== "" && !isZero(quantity))
    .map(({ symbol }: Row) => symbol);
  let sent = 0;
  for (const item of await loadPremiums([...new Set<string>([...held, ...notices.map(({ key }: Row) => key)])])) {
    const notified = notices.find(({ key }: Row) => key === item.key)?.side ?? null;
    const { side, message } = premiumNoticeFor(item, notified);
    if (side === notified) continue;
    const delivered = message === null ? 0 : await push(devices, message, signingKey);
    sent += delivered;
    if (message !== null && delivered === 0) continue; // 보내지 못했으면 다음 확인 때 다시 보낸다
    if (side === null) await remove("pia_premium_notices", { user_id: `eq.${userId}`, key: `eq.${item.key}` });
    else await upsert("pia_premium_notices", [{ user_id: userId, key: item.key, side }]);
  }
  return sent;
}

/** 평균보다 얼마나 비싼지. 확인하지 못했거나 기록이 모자란 것은 빠진다. */
async function loadPremiums(keys: string[]) {
  const funds = await fetchWatchedFunds(keys.filter((key) => key !== GOLD_KEY && !isGold(key)));
  const items: Row[] = [];
  if (keys.some((key) => key === GOLD_KEY || isGold(key)) || funds.some(({ kind }: Row) => kind === "gold")) {
    try {
      items.push({ key: GOLD_KEY, name: "국내 금", excess: goldExcess(await Promise.all(GOLD_URLS.map(loadChart))) });
    } catch (failure) {
      console.error(failure); // 금을 확인하지 못해도 채권은 확인한다
    }
  }
  const bonds = funds.filter(({ kind }: Row) => kind === "bond");
  if (bonds.length === 0) return items;
  await upsert("pia_deviations", bonds.map((fund: Row) => ({ symbol: fund.symbol, date: fund.date, pct: deviationPct(fund) })));
  const history = await select("pia_deviations", {
    select: "symbol,date,pct::text",
    symbol: `in.(${bonds.map(({ symbol }: Row) => symbol)})`,
    date: `gte.${historyFrom(koreanDate(new Date()))}`,
    order: "date.desc",
  });
  for (const fund of bonds) {
    const excess = bondExcess(fund, history.filter(({ symbol }: Row) => symbol === fund.symbol));
    if (excess !== null) items.push({ key: fund.symbol, name: fund.name, excess });
  }
  return items;
}

async function remindRebuys(rebuys: Row[], devices: Row[], signingKey: object) {
  const notice = rebuyNoticeFor(rebuys);
  if (notice === null) return 0;
  const delivered = await push(devices, notice.message, signingKey);
  if (delivered > 0) await update("pia_rebuys", { holding_id: `in.(${notice.holdingIds})` }, { is_notified: true });
  return delivered;
}

/**
 * PC 실행기가 꺼져 있어도 추이가 끊기지 않게 오늘의 평가액을 남긴다. 연동한 계좌는 마지막으로 읽은 잔고로
 * 계산하므로 추정값이다. 실행기가 오늘 남긴 확정값은 바뀌지 않는다. 직접 입력한 계좌는 입력한 수량이 곧 잔고다.
 */
async function recordToday(accounts: Row[]) {
  const date = koreanDate(new Date());
  const rows = accounts
    .filter(({ total }) => total !== null)
    .map(({ id, total, tail }) => ({ account_id: id, date, value: total, is_estimate: tail !== null, balance: null }));
  await rpc("pia_record_daily", { p_rows: rows });
}

/** 새 시세를 받아 저장하고, 앱과 같은 계산으로 현황을 만든다. */
async function loadSnapshot(accounts: Row[], investments: Row[], rankings: Row[]) {
  const classes =
    investments.length === 0
      ? []
      : await select("pia_asset_classes", {
          select: "id,investment_id,name,target_ratio::text,expected_return,rank_role",
          investment_id: `in.(${investments.map(({ id }) => id)})`,
          order: "position,id",
        });
  const accountIds = `in.(${accounts.map(({ id }: Row) => id)})`;
  const loadHoldings = () =>
    select("pia_holdings", {
      select:
        "id,account_id,asset_class_id,is_buy_target,is_excluded,kind,name,symbol,currency," +
        "quantity::text,price::text,price_updated_at,average_cost::text,is_gain_taxed",
      account_id: accountIds,
      order: "id",
    });
  const before = await loadHoldings();
  const rebuys =
    before.length === 0
      ? []
      : await select("pia_rebuys", {
          select: "holding_id,held_quantity::text,sell_quantity::text,planned_on,sold_on,bought_on,is_notified",
          holding_id: `in.(${before.map(({ id }: Row) => id)})`,
        });
  const assemble = (holdings: Row[], rates: Map<string, any>) =>
    buildSnapshot({ accounts, holdings, investments, classes, rebuys, rankings, history: [], cashFlows: null }, rates);

  const currencies = [...new Set(before.map(({ currency }: Row) => currency))];
  const [quotes, rates] = await Promise.all([
    fetchQuotes(symbolsOf(assemble(before, new Map()))),
    fetchRates(currencies),
  ]);
  const now = new Date().toISOString();
  await Promise.all(
    quotes.map(({ symbol, currency, price }: Row) =>
      // 통화가 다르면 다른 종목이거나 잘못 입력한 것이다. 단가를 덮어쓰지 않는다.
      update(
        "pia_holdings",
        { symbol: `eq.${symbol}`, currency: `eq.${currency}`, account_id: accountIds },
        { price, price_updated_at: now },
      ),
    ),
  );
  return assemble(await loadHoldings(), new Map(rates.map((rate: Row) => [rate.currency, ratePerUnit(rate)])));
}

/* ── 보내기 ─────────────────────────────────────────────────── */

/** @returns 받은 기기 수 */
async function push(devices: Row[], message: object, signingKey: object) {
  const results = await Promise.all(devices.map((device) => pushTo(device, message, signingKey)));
  return results.filter(Boolean).length;
}

async function pushTo(device: Row, message: object, signingKey: object) {
  if (!isPushEndpoint(device.endpoint)) return false;
  try {
    const { url, options } = await buildPush(device, JSON.stringify(message), { signingKey, contact: CONTACT });
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(PUSH_TIMEOUT_MS) });
    if (GONE.has(response.status)) await remove("pia_push_subscriptions", { id: `eq.${device.id}` });
    if (!response.ok) console.error(`푸시 서비스가 거부했습니다. (${response.status}) ${await response.text()}`);
    return response.ok;
  } catch (failure) {
    console.error(failure);
    return false;
  }
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}
