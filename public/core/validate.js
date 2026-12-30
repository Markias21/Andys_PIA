/** 화면이 보낸 입력값의 검증과 정규화. 숫자는 정밀도를 잃지 않도록 Dec 로 돌려준다. */

import { isAccountKind, isBroker, isIsaType } from "./accounts.js";
import { BASE_CURRENCY, isSupportedCurrency, labelOf } from "./currency.js";
import { koreanDate } from "./dates.js";
import { ZERO, compare, dec, isDecimal, isZero, sum } from "./decimal.js";
import { ValidationError } from "./errors.js";
import { isInvestmentKind } from "./investments.js";
import { isExpectedReturn } from "./placement.js";
import { RANK_ROLES, isRankRole, leastTargetTotal } from "./ranking.js";
import { MAX_ABOVE_PCT, MAX_BELOW_PCT, roundRatio } from "./rebalance.js";

export const MAX_ASSET_CLASSES = 10;
/** 이탈 기준. 목표보다 아래로 벗어날 때와 위로 벗어날 때를 따로 정한다. */
export const DEFAULT_WARNING_PCT = { below: "20", above: "20" };
export const DEFAULT_CAUTION_PCT = { below: "10", above: "10" };
export const DEFAULT_CASH_LIMIT_PCT = "5";

const DEFAULT_ISA_TYPE = "general";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HUNDRED = dec("100");
const ONE = dec("1");

const CASH_NAME = "현금"; // 자동으로 분류되므로 자산군 이름으로 쓰지 않는다
const NAME_LENGTH = 40;
const CLASS_NAME_LENGTH = 30;
const SYMBOL_LENGTH = 20;

export function normalizeAccount(input) {
  if (!isBroker(input?.broker)) throw new ValidationError("증권사를 골라 주세요.");
  if (!isAccountKind(input?.kind)) throw new ValidationError("계좌 종류를 골라 주세요.");
  const base = { name: text(input.name, "계좌 이름", NAME_LENGTH), broker: input.broker, kind: input.kind };
  if (base.kind !== "isa") return { ...base, openedOn: null, isaType: DEFAULT_ISA_TYPE };
  if (!isIsaType(input.isaType)) throw new ValidationError("ISA 유형을 골라 주세요.");
  return { ...base, openedOn: pastDate(input.openedOn, "가입일"), isaType: input.isaType };
}

/** 비워 둘 수 있는 지난 날짜. */
function pastDate(value, label) {
  if (!value) return null;
  if (!DATE.test(value) || Number.isNaN(Date.parse(value))) throw new ValidationError(`${label}을 날짜로 입력해 주세요.`);
  if (value > koreanDate(new Date())) throw new ValidationError(`${label}은 오늘보다 늦을 수 없습니다.`);
  return value;
}

/**
 * 보유 자산 입력값.
 *
 * 현금은 금액 자체가 수량이고 단가는 언제나 1 이다. 그래서 종목과 같은 방법
 * (수량 × 단가 × 환율)으로 평가액을 구할 수 있다.
 * 종목의 수량은 0 이어도 된다. 아직 없지만 앞으로 살 종목을 미리 넣어 두기 위해서다.
 */
export function normalizeHolding(input) {
  const currency = String(input?.currency ?? BASE_CURRENCY).toUpperCase();
  if (!isSupportedCurrency(currency)) throw new ValidationError("지원하지 않는 통화입니다.");

  if (input?.kind === "cash") {
    return {
      kind: "cash",
      name: labelOf(currency),
      symbol: "",
      currency,
      quantity: nonNegative(input.quantity, "금액"),
      price: ONE,
    };
  }
  return {
    kind: "security",
    name: text(input?.name, "종목 이름", NAME_LENGTH),
    symbol: optionalText(input?.symbol, "종목 코드", SYMBOL_LENGTH).toUpperCase(),
    currency,
    quantity: nonNegative(input?.quantity, "수량"),
    price: positive(input?.price, "현재가"),
  };
}

/**
 * 액티브 투자는 이름과 계좌만 쓰므로 자산군은 비우고 이탈 기준은 기본값으로 둔다.
 * @param {{name, kind, accountIds: number[], warningPct: {below, above}, cautionPct: {below, above}, cashLimitPct,
 *          rankShiftPct: unknown | null, classes: {id?: number, name, targetRatio, rankRole}[]}} input rankShiftPct 가 null 이면 목표 비중을 그대로 쓴다
 */
export function normalizeInvestment(input) {
  if (!isInvestmentKind(input?.kind)) throw new ValidationError("투자의 종류를 골라 주세요.");
  const base = { name: text(input.name, "투자 이름", NAME_LENGTH), kind: input.kind, accountIds: input.accountIds ?? [] };
  if (base.accountIds.length === 0) throw new ValidationError("이 투자에 사용하는 계좌를 하나 이상 골라 주세요.");
  if (base.kind === "active") {
    return {
      ...base,
      classes: [],
      rankShiftPct: null,
      warningPct: thresholdRange(DEFAULT_WARNING_PCT, "경고 기준"),
      cautionPct: thresholdRange(DEFAULT_CAUTION_PCT, "주의 기준"),
      cashLimitPct: dec(DEFAULT_CASH_LIMIT_PCT),
    };
  }

  const rows = Array.isArray(input?.classes) ? input.classes : [];
  if (rows.length < 1) throw new ValidationError("자산군을 하나 이상 만들어 주세요.");
  if (rows.length > MAX_ASSET_CLASSES) {
    throw new ValidationError(`자산군은 최대 ${MAX_ASSET_CLASSES}개까지 만들 수 있습니다.`);
  }

  const rankShiftPct = (input.rankShiftPct ?? null) === null ? null : threshold(input.rankShiftPct, "강한 자산에 더하는 폭", HUNDRED);
  const classes = rows.map((row) => ({
    id: row.id ?? null,
    name: text(row?.name, "자산군 이름", CLASS_NAME_LENGTH),
    targetRatio: ratio(row?.targetRatio),
    expectedReturn: isExpectedReturn(row?.expectedReturn) ? row.expectedReturn : null,
    rankRole: rankShiftPct !== null && isRankRole(row?.rankRole) ? row.rankRole : null,
  }));
  if (new Set(classes.map((row) => row.name)).size !== classes.length) {
    throw new ValidationError("자산군 이름은 중복될 수 없습니다.");
  }
  if (classes.some((row) => row.name === CASH_NAME)) {
    throw new ValidationError("현금은 자동으로 들어가므로 자산군으로 만들지 않아도 됩니다.");
  }
  const total = sum(classes.map((row) => row.targetRatio));
  const least = leastTargetTotal(rankShiftPct);
  if (compare(total, HUNDRED) > 0 || compare(total, least) < 0) {
    const allowed = rankShiftPct === null ? "100%여야" : `${Number(least)}%에서 100% 사이여야`;
    throw new ValidationError(`목표 비중의 합은 ${allowed} 합니다. (현재 ${total}%)`);
  }
  if (rankShiftPct !== null) {
    for (const { code, label } of RANK_ROLES) {
      const matched = classes.filter(({ rankRole }) => rankRole === code);
      if (matched.length !== 1) throw new ValidationError(`순위에서 '${label}'을 맡을 자산군을 하나만 정해 주세요. (현재 ${matched.length}개)`);
      if (isZero(matched[0].targetRatio)) throw new ValidationError(`'${matched[0].name}'의 목표 비중은 0%보다 커야 합니다.`);
    }
  }

  const warningPct = thresholdRange(input?.warningPct, "경고 기준");
  const cautionPct = thresholdRange(input?.cautionPct, "주의 기준");
  if (compare(cautionPct.below, warningPct.below) > 0 || compare(cautionPct.above, warningPct.above) > 0) {
    throw new ValidationError("주의 기준은 경고 기준보다 클 수 없습니다.");
  }
  const cashLimitPct = threshold(input?.cashLimitPct, "현금 알림 기준", HUNDRED);
  return { ...base, classes, rankShiftPct, warningPct, cautionPct, cashLimitPct };
}

/* ── 공통 ───────────────────────────────────────────────────── */

function text(value, label, maxLength) {
  const trimmed = optionalText(value, label, maxLength);
  if (trimmed === "") throw new ValidationError(`${label}을(를) 입력해 주세요.`);
  return trimmed;
}

function optionalText(value, label, maxLength) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed.length > maxLength) {
    throw new ValidationError(`${label}은(는) ${maxLength}자까지 입력할 수 있습니다.`);
  }
  return trimmed;
}

function number(value, label) {
  if (!isDecimal(value)) throw new ValidationError(`${label}은(는) 숫자로 입력해 주세요.`);
  return dec(value);
}

function nonNegative(value, label) {
  const parsed = number(value, label);
  if (compare(parsed, ZERO) < 0) throw new ValidationError(`${label}은(는) 0 이상이어야 합니다.`);
  return parsed;
}

function positive(value, label) {
  const parsed = number(value, label);
  if (compare(parsed, ZERO) <= 0) throw new ValidationError(`${label}은(는) 0보다 커야 합니다.`);
  return parsed;
}

function ratio(value) {
  const parsed = roundRatio(number(value, "목표 비중"));
  if (compare(parsed, ZERO) < 0 || compare(parsed, HUNDRED) > 0) {
    throw new ValidationError("목표 비중은 0에서 100 사이여야 합니다.");
  }
  return parsed;
}

function thresholdRange(range, label) {
  return {
    below: threshold(range?.below, `${label}(아래로)`, MAX_BELOW_PCT),
    above: threshold(range?.above, `${label}(위로)`, MAX_ABOVE_PCT),
  };
}

function threshold(value, label, max) {
  const parsed = roundRatio(number(value, label));
  if (compare(parsed, ZERO) <= 0 || compare(parsed, max) > 0) {
    throw new ValidationError(`${label}은(는) 0보다 크고 ${max}% 이하여야 합니다.`);
  }
  return parsed;
}
