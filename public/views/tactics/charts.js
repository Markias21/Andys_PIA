/** 전술 › 그래프: 지금 조합과 비교 대상을 겹쳐 그린다. */

import { ASSETS, calendarYears, correlations, drawdowns, previousMonth, rollingReturns, weightGrid } from "../../core/backtest.js";
import { ASSET_LABELS, comboName, evaluate } from "../../core/tactics.js";
import { barsPlot, linesPlot, plotLegend, scatterPlot, stackPlot } from "../../plots.js";
import { card, el, help, messageOf } from "../../ui.js";
import { dataTable, rate, ratio, scanBox, scenarioPicker, segmented } from "./shared.js";

const ROLLING_YEARS = 10;
const LEAST_SHOWN = 0.0005; // 0.1%로 반올림되지 않는 비중은 그리지 않는다
const RISKS = [
  { code: "mdd", label: "MDD" },
  { code: "volatility", label: "변동성" },
];

export function chartsScreen(data, tools) {
  const items = tools.combosToDraw().map(({ combo, color }) => ({ combo, color, name: comboName(combo) }));
  const body = el("div", { class: "stack" });
  const render = () => body.replaceChildren(...charts(data, tools, items));
  render();
  return [
    card(
      el("div", { class: "card__title" }, el("h2", { text: "그릴 조합" }), help("세 가지 기준")),
      plotLegend(items),
      el("p", { class: "hint" }, "조합과 비교 대상은 ", el("a", { class: "text-link", href: "#/tactics/calc", text: "계산기" }), "에서 바꿉니다."),
      scenarioPicker(tools, render),
    ),
    body,
  ];
}

function charts(data, tools, items) {
  const scenario = tools.currentScenario();
  const drawn = items.map((item) => ({ ...item, ...evaluate(data, item.combo, scenario) }));
  const { months } = drawn[0].panel;
  const points = [previousMonth(months[0]), ...months]; // 값은 시작한 달의 1 부터 있다
  const seriesOf = (valuesOf) => drawn.map(({ name, color, values }) => ({ name, color, values: valuesOf(values) }));
  const legend = () => items.length > 1 && plotLegend(items);

  return [
    card(
      "자산 성장",
      legend(),
      linesPlot({ months: points, series: seriesOf((values) => values), isLog: true, format: times, label: "처음 1이던 자산의 변화" }),
      el("p", { class: "hint", text: "처음 금액의 몇 배가 되었는지 보여줍니다. 같은 높이는 같은 비율의 변화를 뜻합니다(로그 축)." }),
    ),
    card(
      titled("하락폭", "MDD"),
      legend(),
      linesPlot({ months: points, series: seriesOf(drawdowns), format: percent, formatTick: percentTick, label: "이전 최고점 대비 하락률" }),
    ),
    yearlyCard(drawn, months, legend()),
    rollingCard(seriesOf, months, legend()),
    weightsCard(data, items[0], scenario, months),
    riskCard(tools, drawn, scenario),
    correlationCard(drawn[0].panel),
  ].filter(Boolean);
}

const titled = (title, term) => el("div", { class: "card__title" }, el("h2", { text: title }), help(term));
const times = (value) => `${value >= 10 ? value.toLocaleString("ko-KR", { maximumFractionDigits: 0 }) : Number(value.toFixed(2))}배`;
const percent = (value) => rate(value, 1);
const percentTick = (value) => percent(value).replace(".0%", "%");

function yearlyCard(drawn, months, legend) {
  const series = drawn.map(({ name, color, values }) => ({ name, color, years: calendarYears(values, months) }));
  const groups = series[0].years.map(({ year }) => year);
  const values = series.map((item) => ({ ...item, values: item.years.map(({ value }) => value) }));
  return card(
    "연도별 수익률",
    legend,
    barsPlot({ groups, series: values, format: percent, formatTick: percentTick, label: "연도별 수익률" }),
    el("p", { class: "hint", text: `가로로 밀어 이전 해를 볼 수 있습니다. ${months[0]}부터 ${months.at(-1)}까지라 첫해와 마지막 해는 일부 기간입니다.` }),
    el(
      "details",
      { class: "more" },
      el("summary", { text: "표로 보기" }),
      dataTable(
        ["연도", ...values.map(({ name }) => name)],
        groups.map((year, index) => ({ cells: [year, ...values.map((item) => rate(item.values[index], 1))] })).reverse(),
        "연도별 수익률",
      ),
    ),
  );
}

function rollingCard(seriesOf, months, legend) {
  const series = seriesOf((values) => rollingReturns(values, ROLLING_YEARS));
  if (series[0].values.length < 2) return null;
  return card(
    titled(`${ROLLING_YEARS}년 이동 연수익률`, "이동 구간 수익률"),
    legend,
    linesPlot({ months: months.slice(-series[0].values.length), series, format: percent, formatTick: percentTick, label: `그달까지 ${ROLLING_YEARS}년 동안의 연수익률` }),
    el("p", { class: "hint", text: `그달까지 ${ROLLING_YEARS}년 동안의 연수익률입니다.` }),
  );
}

/** 층이 겹치면 읽을 수 없으므로 지금 조합만 그린다. */
function weightsCard(data, { combo, name }, scenario, months) {
  const weights = ASSETS.map(() => new Float64Array(months.length));
  const rebalanced = new Set();
  evaluate(data, combo, scenario, (t, current, isRebalanced) => {
    current.forEach((weight, asset) => {
      weights[asset][t] = weight;
    });
    if (isRebalanced) rebalanced.add(t);
  });
  const layers = ASSETS.map((asset, index) => ({ name: ASSET_LABELS[asset], color: index, values: weights[index] })).filter(({ values }) =>
    values.some((value) => value >= LEAST_SHOWN),
  );
  return card(
    titled("자산군 비중의 변화", "리밸런싱"),
    el("p", { class: "tactics-mix", text: name }),
    plotLegend(layers),
    stackPlot({
      months,
      layers,
      noteAt: (index) => (rebalanced.has(index) ? " · 리밸런싱" : ""),
      format: percent, formatTick: percentTick,
      label: "월말의 자산군 비중",
    }),
    el("p", { class: "hint", text: `월말의 비중이며, 리밸런싱한 달은 되돌리기 직전의 비중입니다. 이 기간에 ${rebalanced.size}번 되돌렸습니다.` }),
  );
}

function riskCard(tools, drawn, scenario) {
  let risk = RISKS[0];
  let results = null;
  const plot = el("div", {});
  const render = () => {
    if (results === null) return;
    const mixes = weightGrid();
    plot.replaceChildren(
      scatterPlot({
        clouds: [
          { x: results[risk.code], y: results.cagr, nameAt: (index) => mixes[index].map((weight) => Math.round(weight * 100)).join("/") },
        ],
        points: drawn.map(({ name, color, metrics }) => ({ name, color, x: metrics[risk.code], y: metrics.cagr })),
        format: percent, formatTick: percentTick,
        xLabel: risk.label,
        yLabel: "연수익률",
        label: `5% 단위 모든 조합의 ${risk.label}와 연수익률`,
      }),
    );
  };
  const scan = scanBox({
    messageOf,
    start: (onProgress) => tools.scanAll(drawn[0].combo, scenario, onProgress),
    onDone: (scanned) => {
      results = scanned;
      render();
      return plot;
    },
  });
  return card(
    titled("위험과 수익", "위험과 수익"),
    segmented(RISKS, risk.code, "가로축", (code) => {
      risk = RISKS.find((item) => item.code === code);
      render();
    }),
    plotLegend(drawn),
    scan.node,
    el("p", { class: "hint", text: "회색 점은 지금 조합과 같은 설정으로 계산한 5% 단위의 모든 조합입니다." }),
  );
}

function correlationCard(panel) {
  const matrix = correlations(panel);
  const cell = (value) => {
    const node = el("span", { class: "heat", text: ratio(value) });
    if (!Number.isNaN(value)) {
      node.style.setProperty("--heat", `${Math.round(Math.abs(value) * 60)}%`);
      node.classList.add(value < 0 ? "heat--negative" : "heat--positive");
    }
    return node;
  };
  return card(
    titled("자산군 상관계수", "상관계수"),
    dataTable(
      ["", ...ASSETS.map((asset) => ASSET_LABELS[asset])],
      ASSETS.map((asset, row) => ({ cells: [ASSET_LABELS[asset], ...matrix[row].map(cell)] })),
      "자산군 상관계수",
    ),
  );
}
