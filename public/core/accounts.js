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

const labelIn = (items, code) => items.find((item) => item.code === code)?.label ?? code;

export const isBroker = (code) => BROKERS.some((item) => item.code === code);
export const isAccountKind = (code) => ACCOUNT_KINDS.some((item) => item.code === code);

/** 예: "키움증권 · ISA" */
export function describeAccount({ broker, kind }) {
  return `${labelIn(BROKERS, broker)} · ${labelIn(ACCOUNT_KINDS, kind)}`;
}
