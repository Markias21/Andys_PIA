/** 전술 › 계산기의 이전 방식과 비교: 비중을 덜 채우고 남은 몫을 1위 자산에 넣는 조합을, 100%를 채운 기본 비중과 견준다. */

import { drawdowns, previousMonth } from "../../core/backtest.js";
import { PERIODS, WITHOUT_MOMENTUM, DEFAULT_COMBO, comboName, evaluateRecent, spareOf, weightsText } from "../../core/tactics.js";
import { linesPlot, plotLegend } from "../../plots.js";
import { card, el, help } from "../../ui.js";
import { dataTable, rate, ratio, scenarioPicker, segmented, swatch } from "./shared.js";

const percent = (value) => rate(value, 1);
const percentTick = (value) => percent(value).replace(".0%", "%");
const times = (value) => `${value.toLocaleString("ko-KR", { maximumFractionDigits: value >= 10 ? 0 : 2 })}배`;

const VIEWS = [
  { code: "growth", label: "자산 성장", valuesOf: (values) => values, isLog: true, format: times, formatTick: times },
  { code: "drawdown", label: "하락폭", valuesOf: drawdowns, isLog: false, format: percent, formatTick: percentTick },
];

/** 다시 그려도 고른 것을 유지한다. */
let view = VIEWS[0];
let period = PERIODS[0];

/** 남은 비중이 없으면 이전 방식과 같으므로 null 을 돌려준다. */
export function spareCard(data, tools, combo) {
  if (Number(spareOf(combo)) === 0) return null;
  const before = { ...combo, weights: DEFAULT_COMBO.weights };
  const methods = [
    { name: `지금: ${weightsText(combo.weights)}`, combo },
    { name: `이전: ${weightsText(before.weights)}`, combo: before },
    { name: `리밸런싱만: ${weightsText(before.weights)}`, combo: { ...before, momentum: WITHOUT_MOMENTUM } },
  ].map((method, color) => ({ ...method, color }));
  const body = el("div", {});

  function render() {
    const results = methods.map((method) => ({ ...method, ...evaluateRecent(data, method.combo, tools.currentScenario(), period.years) }));
    const { months } = results[0];
    body.replaceChildren(
      dataTable(
        ["방법", "연수익률", "샤프지수", "MDD", "한 해 거래"],
        results.map(({ name, color, cagr, sharpe, mdd, tradesPerYear }) => ({
          isCurrent: color === 0,
          cells: [el("span", { class: "combo-name" }, swatch(color), name), percent(cagr), ratio(sharpe), percent(mdd), `${tradesPerYear.toFixed(1)}회`],
        })),
        "이전 방식과 비교",
      ),
      segmented(VIEWS, view.code, "그래프의 종류", (code) => {
        view = VIEWS.find((item) => item.code === code);
        render();
      }),
      plotLegend(methods),
      linesPlot({
        months: [previousMonth(months[0]), ...months],
        series: results.map(({ name, color, values }) => ({ name, color, values: view.valuesOf(values) })),
        isLog: view.isLog,
        format: view.format,
        formatTick: view.formatTick,
        label: view.label,
      }),
    );
  }

  render();
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "이전 방식과 비교" }), help("남은 비중")),
    el("p", { class: "hint", text: `지금 조합은 ${comboName(combo)}입니다. 이전 방식은 기본 비중을 100% 채우고 같은 추세 전략을 쓴 것입니다.` }),
    scenarioPicker(tools, render),
    segmented(PERIODS, period.code, "비교할 최근 기간", (code) => {
      period = PERIODS.find((item) => item.code === code);
      render();
    }),
    body,
  );
}
