/**
 * 절세 계산에 쓰는 세율과 한도. 숫자는 이 파일에만 적는다.
 *
 * 해가 바뀌거나 세법이 바뀌면 아래 출처를 다시 확인하고 CHECKED_ON 과 함께 고친다.
 * 세율은 지방소득세를 더한 값이다. 금액은 원이다.
 */

import { dec } from "./decimal.js";

export const CHECKED_ON = "2026-12-26";

/** 해외주식의 양도소득. 한 해의 이익과 손실을 합쳐 공제한 뒤 과세한다. 손실은 다음 해로 넘어가지 않는다. */
export const OVERSEAS = {
  deduction: dec("2500000"),
  ratePct: dec("22"),
};

/** 국내 상장 ETF 중 국내 주식형이 아닌 것의 매매차익과 모든 분배금. */
export const FUND_RATE_PCT = dec("15.4");

export const ISA = {
  taxFree: { general: dec("2000000"), low_income: dec("4000000") },
  ratePct: dec("9.9"), // 비과세 한도를 넘는 이익
  yearlyDeposit: dec("20000000"), // 쓰지 않은 한도는 다음 해로 넘어간다
  maxCarriedYears: 4, // 총 납입 한도 1억 원
  minimumYears: 3, // 이보다 일찍 해지하면 덜 낸 세금을 내야 한다
};

/**
 * 미국 주식을 팔아 그해의 손익에 넣을 수 있는 마지막 날(미국 현지 날짜). 결제일이 그해 안이어야 한다.
 * 해마다 증권사 공지를 확인해 추가한다. 없는 해에는 여유를 둔 날짜로 안내한다.
 */
export const LAST_US_SALE_DATES = { 2026: "2026-12-29" };
export const EARLY_LAST_SALE_DAY = "12-26";

/** 팔고 다시 살 때 드는 비용의 가정(%). 키움증권 미국 주식 온라인 기본 수수료 0.25% 를 두 번 낸다고 본다. */
export const ROUND_TRIP_COST_PCT = dec("0.5");

/** 화면의 '기준과 출처' 에 그대로 보인다. */
export const TAX_SOURCES = [
  {
    text: "해외주식: 한 해의 이익과 손실을 합쳐 250만 원을 공제하고 22%(지방소득세 포함)를 냅니다. 다음 해 5월에 신고합니다.",
    title: "소득세법 제102조~제104조",
    url: "https://www.law.go.kr/법령/소득세법/제103조",
  },
  {
    text: "올해 손익에 넣으려면 결제가 올해 끝나야 합니다. 2026년은 미국 현지 12월 29일 체결분까지입니다.",
    title: "한국경제 2026-12-24",
    url: "https://www.hankyung.com/article/202612240226i",
  },
  {
    text: "팔고 같은 날 다시 사면 증권사의 계산 방식에 따라 손실이 인정되지 않을 수 있습니다.",
    title: "한국경제 2026-12-04",
    url: "https://www.hankyung.com/article/2026120401656",
  },
  {
    text: "ISA: 이익 200만 원(서민형 400만 원)까지 세금이 없고, 넘는 금액은 9.9%입니다. 3년 이상 유지해야 합니다. 납입 한도는 한 해 2,000만 원, 모두 1억 원입니다.",
    title: "조세특례제한법 제91조의18",
    url: "https://www.law.go.kr/법령/조세특례제한법/제91조의18",
  },
  {
    text: "ISA의 납입 한도는 매년 1월 1일에 새로 생기고, 쓰지 않은 한도는 다음 해로 넘어갑니다.",
    title: "비즈워치 2026-12-10",
    url: "https://news.bizwatch.co.kr/article/market/2026/12/10/0009",
  },
  {
    text: "해외지수·채권 ETF: 매매차익과 분배금에 15.4%를 냅니다. 국내 주식형 ETF의 매매차익에는 세금이 없습니다.",
    title: "아시아경제 2026-08-19",
    url: "https://view.asiae.co.kr/article/2026081915244676925",
  },
  {
    text: "KRX 금현물: 매매차익에 양도소득세와 배당소득세가 없고 금융소득 종합과세에도 더하지 않습니다. 실물로 찾을 때는 부가가치세 10%를 냅니다.",
    title: "한국거래소 금시장의 장점",
    url: "https://open.krx.co.kr/contents/OPN/01/01050206/OPN01050206.jsp",
  },
  {
    text: "연금저축과 IRP: 합쳐서 한 해 900만 원(연금저축은 600만 원)까지 넣은 돈의 13.2%(소득이 적으면 16.5%)를 돌려받습니다. 12월 31일까지 넣은 돈만 올해 몫입니다.",
    title: "소득세법 제59조의3",
    url: "https://www.law.go.kr/법령/소득세법/제59조의3",
  },
];
