/** 투자의 종류. DB 의 check 제약(supabase/schema.sql)과 값을 맞춘다. */

export const INVESTMENT_KINDS = [
  { code: "passive", label: "패시브", hint: "목표 비중을 정하고, 벗어나면 리밸런싱합니다." },
  { code: "active", label: "액티브", hint: "등록한 계좌의 자산 추이와 보유 종목만 봅니다." },
];

export const isInvestmentKind = (code) => INVESTMENT_KINDS.some((item) => item.code === code);
