/**
 * 어느 자산군을 어느 계좌에 담을지 정한다. 자산군의 목표 비중은 바꾸지 않는다. 순수 계산 모듈이다.
 *
 * ISA 와 연금 계좌는 넣을 수 있는 돈이 정해져 있으므로, 일반 계좌라면 세금을 많이 낼 자산부터 담는다.
 * 기대 수익이 높고 이익에 세금이 붙는 자산이 먼저다. 원래 세금이 없는 자산(금현물 계좌의 금, 국내 주식형 ETF)은
 * 담아도 아끼는 세금이 거의 없으므로 마지막이다.
 */

import { TAX_SHELTERED_KINDS } from "./accounts.js";
import { ZERO, compare, minimum, subtract, sum } from "./decimal.js";
import { saleTaxKind } from "./tax.js";

/** DB 의 check 제약(supabase/schema.sql)과 값을 맞춘다. 기대 수익이 높은 것부터 적는다. */
export const EXPECTED_RETURNS = [
  { code: "high", label: "높음" },
  { code: "normal", label: "보통" },
  { code: "low", label: "낮음" },
];

export const isExpectedReturn = (code) => EXPECTED_RETURNS.some((item) => item.code === code);

const GUESSES = [
  ["high", /주식|지수|성장|배당|S&P|나스닥|코스피|코스닥|반도체|주$/i],
  ["low", /단기|예금|파킹|머니마켓|MMF|CMA|(^|\D)[1-5]년/i],
  ["normal", /장기|\d{2}년/],
  ["low", /채권|국채|국고채|회사채|채$/],
];

/** 사용자가 정하지 않은 자산군은 이름으로 짐작한다. */
export function guessExpectedReturn(name) {
  return GUESSES.find(([, pattern]) => pattern.test(name))?.[0] ?? "normal";
}

/** 일반 계좌에서 담으면 이익에 세금이 붙는 자산군인지. 금현물 계좌에서 살 수 있으면 세금이 없다. */
function isTaxedOutside({ holdings }, accountKinds) {
  const targets = holdings.filter((item) => item.isBuyTarget);
  if (targets.some((item) => accountKinds.get(item.accountId) === "gold")) return false;
  return targets.some((item) => saleTaxKind(item, "general") !== "none");
}

/**
 * ISA 와 연금 계좌에 먼저 담을 순서.
 * @param {{name: string, expectedReturn: string, holdings: object[]}[]} classes
 * @param {Map<number, string>} accountKinds 계좌 id → 계좌 종류
 * @returns {{assetClass: object, isTaxed: boolean, rank: number}[]} rank 가 같으면 어느 것을 먼저 담아도 된다
 */
export function shelterOrder(classes, accountKinds) {
  const levels = EXPECTED_RETURNS.map(({ code }) => code);
  return classes
    .map((assetClass) => {
      const isTaxed = isTaxedOutside(assetClass, accountKinds);
      const rank = levels.indexOf(assetClass.expectedReturn) + (isTaxed ? 0 : levels.length);
      return { assetClass, isTaxed, rank };
    })
    .sort((a, b) => a.rank - b.rank);
}

/**
 * 자산군별 목표 금액을 절세 계좌마다의 몫과 나머지 계좌의 몫으로 나눈다. 절세 계좌의 돈은 빼지도 더 넣지도 않는다.
 *
 * @param {{name: string, difference: Dec, expectedReturn: string, holdings: object[]}[]} classes
 * @param {object[]} cashHoldings
 * @param {Map<number, string>} accountKinds
 * @param {(assetClass: object, accountId: number) => boolean} canBuy 그 계좌에서 그 자산군을 더 살 수 있는지
 * @returns {{accountIds: number[], differences: Dec[]}[] | null} differences 는 classes 와 같은 순서다.
 *          절세 계좌가 없거나, 그 돈을 모두 담을 만큼 살 수 있는 자산이 없으면 null.
 */
export function placeByTax(classes, cashHoldings, accountKinds, canBuy) {
  const shelters = [...accountKinds].filter(([, kind]) => TAX_SHELTERED_KINDS.has(kind)).map(([id]) => id);
  if (shelters.length === 0) return null;

  const order = shelterOrder(classes, accountKinds);
  const valueIn = ({ holdings }, ids) => sum(holdings.filter((item) => ids.includes(item.accountId)).map((item) => item.value));
  const left = new Map(classes.map((item) => [item, sum([...item.holdings.map(({ value }) => value), item.difference])]));

  const groups = [];
  for (const id of shelters) {
    const placed = new Map(classes.map((item) => [item, ZERO]));
    let room = sum([...classes.map((item) => valueIn(item, [id])), valueIn({ holdings: cashHoldings }, [id])]);
    const place = (assetClass, limit) => {
      const amount = minimum(minimum(limit, left.get(assetClass)), room);
      placed.set(assetClass, sum([placed.get(assetClass), amount]));
      left.set(assetClass, subtract(left.get(assetClass), amount));
      room = subtract(room, amount);
    };
    for (const rank of new Set(order.map((item) => item.rank))) {
      const same = order.filter((item) => item.rank === rank).map(({ assetClass }) => assetClass);
      // 순서가 같으면 이미 담은 것을 그대로 두어 거래를 줄인다.
      for (const assetClass of same) place(assetClass, valueIn(assetClass, [id]));
      for (const assetClass of same) if (canBuy(assetClass, id)) place(assetClass, left.get(assetClass));
    }
    if (compare(room, ZERO) > 0) return null;
    groups.push({ accountIds: [id], differences: classes.map((item) => subtract(placed.get(item), valueIn(item, [id]))) });
  }

  const others = [...accountKinds.keys()].filter((id) => !shelters.includes(id));
  groups.push({ accountIds: others, differences: classes.map((item) => subtract(left.get(item), valueIn(item, others))) });
  return groups;
}
