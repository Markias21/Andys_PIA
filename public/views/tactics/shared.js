/** 전술 화면들이 함께 쓰는 조각. */

import { seriesColor } from "../../chart.js";
import { compare, isDecimal } from "../../core/decimal.js";
import { SCENARIOS } from "../../core/tactics.js";
import { el, help } from "../../ui.js";

const NOT_AVAILABLE = "-";

/* ── 숫자 표기. 엔진의 값은 소수(0.05 = 5%)이고, 계산할 수 없으면 NaN 이다 ── */

const fixed = (value, digits) => value.toFixed(digits).replace(/^-(0(\.0+)?)$/, "$1");

export function rate(value, digits = 2) {
  return Number.isNaN(value) ? NOT_AVAILABLE : `${fixed(value * 100, digits)}%`;
}

export function ratio(value) {
  return Number.isNaN(value) ? NOT_AVAILABLE : fixed(value, 2);
}

/** 조건 입력칸의 값이 0에서 100 사이의 숫자인지 확인한다. */
export const isPercent = (value) => isDecimal(String(value)) && compare(String(value), "0") >= 0 && compare(String(value), "100") <= 0;

/* ── 고르기 ─────────────────────────────────────────────────── */

/** 하나만 켜지는 단추 묶음. 고를 때마다 onSelect 를 부른다. */
export function segmented(items, selected, label, onSelect) {
  const buttons = items.map(({ code, label: text }) =>
    el("button", {
      class: "segmented__item",
      type: "button",
      text,
      onclick: () => {
        mark(code);
        onSelect(code);
      },
    }),
  );
  function mark(chosen) {
    items.forEach(({ code }, index) => {
      buttons[index].classList.toggle("segmented__item--on", code === chosen);
      buttons[index].setAttribute("aria-pressed", String(code === chosen));
    });
  }
  mark(selected);
  return el("div", { class: "segmented segmented--wide", role: "group", "aria-label": label }, buttons);
}

/** 세 가지 기준 중 하나. 고른 기준은 다른 화면에서도 유지된다. */
export function scenarioPicker(tools, onChange) {
  return segmented(SCENARIOS, tools.currentScenario(), "계산 기준", (code) => {
    tools.setScenario(code);
    onChange();
  });
}

/* ── 표 ─────────────────────────────────────────────────────── */

/** 좁은 화면에서는 첫 칸을 고정하고 가로로 민다. rows 의 cells 첫 번째가 줄의 이름이다. */
export function dataTable(heads, rows, caption) {
  return el(
    "div",
    { class: "table-scroll", tabIndex: 0, role: "region", "aria-label": caption },
    el(
      "table",
      { class: "data-table" },
      el("thead", {}, el("tr", {}, heads.map((head) => el("th", { scope: "col" }, head)))),
      el(
        "tbody",
        {},
        rows.map(({ cells: [name, ...values], isCurrent }) =>
          el(
            "tr",
            { class: isCurrent ? "data-table__current" : null },
            el("th", { scope: "row" }, name),
            values.map((value) => el("td", {}, value)),
          ),
        ),
      ),
    ),
  );
}

export const small = (text) => el("span", { class: "data-table__sub", text });

/** 지표 표의 줄. term 이 있으면 설명 단추가 붙는다. */
const MAIN_METRICS = [
  { name: "연수익률", term: "연수익률", cell: ({ cagr }) => rate(cagr) },
  { name: "변동성", term: "변동성", cell: ({ volatility }) => rate(volatility, 1) },
  { name: "샤프지수", term: "샤프지수", cell: ({ sharpe }) => ratio(sharpe) },
  { name: "MDD", term: "MDD", cell: ({ mdd }) => rate(mdd, 1) },
  { name: "MDD 고점", cell: ({ mddPeak }) => mddPeak },
  { name: "MDD 저점", cell: ({ mddTrough }) => mddTrough },
  { name: "MDD 회복", cell: ({ mddRecovery }) => mddRecovery ?? "미회복" },
  { name: "최악의 해", term: "최악의 해", cell: ({ worstYear }) => [rate(worstYear.value, 1), small(`${worstYear.year}년`)] },
  { name: "최악의 10년", term: "최악의 10년", cell: ({ rolling10 }) => (rolling10 ? rate(rolling10.min) : NOT_AVAILABLE) },
  {
    name: "리밸런싱",
    term: "리밸런싱",
    cell: ({ rebalances, yearsPerRebalance }) => [`${rebalances}회`, yearsPerRebalance !== null && small(`${yearsPerRebalance.toFixed(1)}년마다`)],
  },
];

const rollingRows = (name, key) =>
  [
    ["최저", "min"],
    ["중앙값", "median"],
    ["최고", "max"],
  ].map(([label, part], index) => ({
    name: `${name} ${label}`,
    term: index === 0 ? "이동 구간 수익률" : undefined,
    cell: (metrics) => (metrics[key] ? rate(metrics[key][part]) : NOT_AVAILABLE),
  }));

const MORE_METRICS = [
  { name: "소르티노 지수", term: "소르티노 지수", cell: ({ sortino }) => ratio(sortino) },
  { name: "칼마 지수", term: "칼마 지수", cell: ({ calmar }) => ratio(calmar) },
  { name: "최고의 해", cell: ({ bestYear }) => [rate(bestYear.value, 1), small(`${bestYear.year}년`)] },
  { name: "수익이 난 해", term: "수익이 난 해", cell: ({ positiveYears }) => rate(positiveYears, 0) },
  ...rollingRows("3년", "rolling3"),
  ...rollingRows("5년", "rolling5"),
];

/** 세 가지 기준의 지표를 나란히 보여준다. evaluations 는 SCENARIOS 와 같은 순서다. */
function metricsTable(rows, evaluations, caption) {
  return dataTable(
    ["지표", ...SCENARIOS.map(({ code, label }, index) => [label, small(`${evaluations[index].panel.months[0].slice(0, 4)}년부터`)])],
    rows.map(({ name, term, cell }) => ({
      cells: [el("span", { class: "metric-name" }, name, term && help(term)), ...evaluations.map(({ metrics }) => cell(metrics))],
    })),
    caption,
  );
}

export const mainMetricsTable = (evaluations) => metricsTable(MAIN_METRICS, evaluations, "세 가지 기준의 지표");
export const moreMetricsTable = (evaluations) => metricsTable(MORE_METRICS, evaluations, "세 가지 기준의 자세한 지표");

/** 여러 조합을 나란히 비교하는 표의 제목과 칸. */
export const COMPARE_HEADS = ["연수익률", "샤프지수", "MDD", "최악의 해", "변동성"];
export const compareCells = ({ cagr, volatility, sharpe, mdd, worstYear }) => [
  rate(cagr),
  ratio(sharpe),
  rate(mdd, 1),
  [rate(worstYear.value, 1), small(`${worstYear.year}년`)],
  rate(volatility, 1),
];

/* ── 조합 ───────────────────────────────────────────────────── */

/** 누르면 그 조합을 계산기에서 연다. */
export function openInCalculator(tools, combo, text, attributes = {}) {
  return el("a", { class: "text-link", href: "#/tactics/calc", text, onclick: () => tools.setCurrentCombo(combo), ...attributes });
}

export function swatch(color) {
  const node = el("span", { class: "legend__swatch" });
  node.style.background = seriesColor(color);
  return node;
}

/* ── 오래 걸리는 계산 ───────────────────────────────────────── */

/** 전체 조합을 계산하는 동안 진행률을 보여주고, 끝나면 onDone 이 만든 화면으로 바꾼다. */
export function scanBox({ start, onDone, messageOf }) {
  const box = el("div", {});
  let run = 0;
  async function begin() {
    const mine = ++run; // 기준을 바꾸면 먼저 시작한 계산의 결과는 버린다
    const bar = el("progress", { max: 1, value: 0, "aria-label": "계산 진행률" });
    const text = el("p", { class: "hint", role: "status", text: "모든 조합을 계산하는 중입니다." });
    box.replaceChildren(text, bar);
    try {
      const result = await start((progress) => {
        bar.value = progress;
      });
      if (mine === run) box.replaceChildren(onDone(result));
    } catch (failure) {
      if (mine !== run) return;
      box.replaceChildren(
        el("p", { class: "form-error", role: "alert", text: messageOf(failure) }),
        el("button", { class: "btn btn--secondary", type: "button", text: "다시 시도", onclick: begin }),
      );
    }
  }
  begin();
  return { node: box, restart: begin };
}
