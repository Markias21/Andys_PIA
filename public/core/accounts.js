/** 계좌의 증권사와 종류. DB 의 check 제약(supabase/schema.sql)과 값을 맞춘다. */

export const BROKERS = [
  { code: "kiwoom", label: "키움증권" },
  { code: "toss", label: "토스증권" },
  { code: "other", label: "기타" },
];

export const ACCOUNT_KINDS = [
  { code: "general", label: "위탁종합" },
  { code: "isa", label: "ISA" },
  { code: "gold", label: "금현물" },
  { code: "pension", label: "연금저축" },
  { code: "irp", label: "IRP" },
];

/** 이익에 붙는 세금을 줄이거나 미루는 계좌. 돈을 빼면 혜택을 잃을 수 있어 이체하라고 제안하지 않는다. */
export const TAX_SHELTERED_KINDS = new Set(["isa", "pension", "irp"]);

export const ISA_TYPES = [
  { code: "general", label: "일반형 (비과세 200만 원)" },
  { code: "low_income", label: "서민형·농어민형 (비과세 400만 원)" },
];

const labelIn = (items, code) => items.find((item) => item.code === code)?.label ?? code;

export const isBroker = (code) => BROKERS.some((item) => item.code === code);
export const isIsaType = (code) => ISA_TYPES.some((item) => item.code === code);
export const isAccountKind = (code) => ACCOUNT_KINDS.some((item) => item.code === code);

/** 예: "키움증권 · ISA" */
export function describeAccount({ broker, kind }) {
  return `${labelIn(BROKERS, broker)} · ${labelIn(ACCOUNT_KINDS, kind)}`;
}
