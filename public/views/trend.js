/** 홈의 자산 추이. PC 실행기가 하루에 하나씩 남긴 평가액을 보여준다. */

import { lineChart } from "../chart.js";
import { dec, compare, divide, multiply, subtract, ZERO } from "../core/decimal.js";
import { totalHistory } from "../core/snapshot.js";
import { card, el, money, percent, selectInput } from "../ui.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const RATIO_SCALE = 6;
const PERIODS = [
  { label: "1개월", days: 30 },
  { label: "1년", days: 365 },
  { label: "전체", days: Infinity },
];
const ALL_ACCOUNTS = "all";

/** 아직 한 번도 기록하지 않았으면 null. */
export function trendCard(accounts) {
  const recorded = accounts.filter((account) => account.history.length > 0);
  if (recorded.length === 0) return null;

  let period = PERIODS[0];
  const target = selectInput(
    [
      { code: ALL_ACCOUNTS, label: "전체 계좌" },
      ...recorded.map(({ id, name }) => ({ code: String(id), label: name })),
    ],
    ALL_ACCOUNTS,
    { "aria-label": "추이를 볼 계좌", onchange: () => render() },
  );
  const periods = el("div", { class: "segmented" });
  const body = el("div", {});

  function render() {
    periods.replaceChildren(
      ...PERIODS.map((item) =>
        el("button", {
          class: `segmented__item${item === period ? " segmented__item--on" : ""}`,
          type: "button",
          text: item.label,
          "aria-pressed": String(item === period),
          onclick: () => {
            period = item;
            render();
          },
        }),
      ),
    );
    const selected = recorded.filter(({ id }) => target.value === ALL_ACCOUNTS || String(id) === target.value);
    body.replaceChildren(...trendBody(within(totalHistory(selected), period.days)));
  }

  render();
  return card("자산 추이", el("div", { class: "trend-filters" }, periods, target), body);
}

/** 마지막 기록에서 days 일 전까지. */
function within(points, days) {
  const last = Date.parse(points.at(-1).date);
  return points.filter(({ date }) => last - Date.parse(date) <= days * DAY_MS);
}

function trendBody(points) {
  if (points.length === 1) {
    return [
      el("p", { class: "hint", text: `${points[0].date}의 기록이 하나 있습니다. 하루 더 쌓이면 변화가 보입니다.` }),
    ];
  }
  const [first, last] = [points[0].value, points.at(-1).value];
  return [
    el("p", { class: "trend-change", text: changeText(first, last) }),
    lineChart(points, { formatValue: money }),
    el("p", { class: "hint", text: "입출금한 돈과 새로 추가한 계좌의 자산도 포함된 변화이며, 수익률이 아닙니다." }),
    el(
      "details",
      {},
      el("summary", { class: "hint", text: "표로 보기" }),
      el(
        "table",
        { class: "trend-table" },
        el("tr", {}, el("th", { text: "날짜" }), el("th", { text: "평가액" })),
        points.toReversed().map(({ date, value }) => el("tr", {}, el("td", { text: date }), el("td", { text: money(value) }))),
      ),
    ),
  ];
}

/** 예: "+120,000원 (+1.20%)" */
function changeText(first, last) {
  const change = subtract(last, first);
  const sign = compare(change, ZERO) > 0 ? "+" : "";
  if (compare(first, ZERO) === 0) return `${sign}${money(change)}`;
  const ratio = multiply(divide(change, first, RATIO_SCALE), dec("100"));
  return `${sign}${money(change)} (${sign}${percent(ratio)})`;
}
