/** 전술 › 규칙: 같은 비중에 여러 리밸런싱 규칙과 추세 전략을 적용한 결과. 최근 몇 년만 떼어 볼 수도 있다. */

import {
  CHECKS,
  PERIODS,
  SORTS,
  bandGrid,
  comboName,
  evaluateRecent,
  isSameCombo,
  methodsToCompare,
  momentumName,
  momentumParts,
  momentumsToCompare,
  ruleName,
  ruleParts,
  rulesToCompare,
  strategyDots,
} from "../../core/tactics.js";
import { plotLegend, scatterPlot } from "../../plots.js";
import { card, el, help } from "../../ui.js";
import { mixesCard } from "./mixes.js";
import { notesCard } from "./notes.js";
import { dataTable, rate, ratio, scenarioPicker, segmented, small } from "./shared.js";

const FORMATS = { sharpe: ratio, cagr: rate, mdd: (value) => rate(value, 1) };
const MAX_HEAT = 45; // 가장 좋은 칸의 색 농도(%)

const RESULT_HEADS = ["연수익률", "샤프지수", "MDD", "최악의 해", "주기"];
const resultCells = ({ cagr, sharpe, mdd, worstYear, yearsPerRebalance }) => [
  rate(cagr),
  ratio(sharpe),
  rate(mdd, 1),
  rate(worstYear.value, 1),
  periodText(yearsPerRebalance),
];

/** 1년보다 짧으면 개월로 적는다. */
function periodText(years) {
  if (years === null) return "없음";
  return years < 1 ? `${(years * 12).toFixed(1)}개월` : `${years.toFixed(1)}년`;
}

/** 다른 화면에 다녀와도 고른 지표와 기간을 유지한다. */
let metric = SORTS[0].code;
let period = PERIODS[0];

export function rulesScreen(data, tools) {
  const combo = tools.currentCombo();
  const body = el("div", { class: "stack" });
  const measure = (target) => evaluateRecent(data, target, tools.currentScenario(), period.years);
  const render = () =>
    body.replaceChildren(
      ...[
        methodCard(measure, combo),
        dotsCard(strategyDots(data, combo, tools.currentScenario(), period.years)),
        mixesCard(measure, tools, combo),
        gridCard(measure, combo),
        listCard(measure, combo),
        momentumCard(measure, combo),
      ].filter(Boolean),
    );
  render();
  return [
    card(
      el("div", { class: "card__title" }, el("h2", { text: "비교할 조합" }), help("세 가지 기준")),
      el("p", { class: "tactics-mix", text: comboName(combo) }),
      scenarioPicker(tools, render),
      segmented(PERIODS, period.code, "비교할 최근 기간", (code) => {
        period = PERIODS.find((item) => item.code === code);
        render();
      }),
      el("p", { class: "hint" }, "비중과 지금 규칙은 ", el("a", { class: "text-link", href: "#/tactics/calc", text: "계산기" }), "에서 바꿉니다."),
    ),
    body,
    notesCard(),
  ];
}

/** 지금 비중을 여러 방법으로 굴린 결과와 널리 쓰이는 비중의 결과를 나란히 둔다. */
function methodCard(measure, combo) {
  const rows = methodsToCompare(combo).map((method) => ({ ...method, metrics: measure(method.combo) }));
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "방법별 성과" }), help("방법별 성과")),
    dataTable(
      ["방법", "연수익률", "샤프지수", "MDD", "최악의 해", "자산", "한 해 거래"],
      rows.map(({ name, combo: target, metrics }) => {
        const isCurrent = isSameCombo(target, combo);
        return {
          isCurrent,
          cells: [
            [name, isCurrent && name !== "지금 조합" && small("지금 조합")],
            rate(metrics.cagr),
            ratio(metrics.sharpe),
            rate(metrics.mdd, 1),
            [rate(metrics.worstYear.value, 1), small(`${metrics.worstYear.year}년`)],
            `${metrics.growth.toLocaleString("ko-KR", { maximumFractionDigits: metrics.growth < 10 ? 2 : 0 })}배`,
            `${metrics.tradesPerYear.toFixed(1)}회`,
          ],
        };
      }),
      "방법별 성과",
    ),
    el("p", { class: "hint", text: `${rows[0].metrics.from}부터의 성과입니다. 짧은 기간은 그때의 시장에 크게 좌우되므로 전체 기간과 함께 보세요.` }),
  );
}

/** 두 추세 전략의 설정마다 점을 하나씩 찍는다. 리밸런싱만 한 결과를 기준선으로 긋는다. */
function dotsCard({ base, groups }) {
  if (groups.length === 0) return null;
  const at = ({ mdd, cagr }) => ({ x: mdd, y: cagr });
  const baseColor = groups.length;
  const basePoint = { name: "리밸런싱만", color: baseColor, ...at(base) };
  const betterShare = ({ dots }) => dots.filter(({ metrics }) => metrics.sharpe > base.sharpe).length / dots.length;
  const shares = groups.map((group) => `${group.name} ${rate(betterShare(group), 0)}`).join(", ");
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "점도표" }), help("점도표")),
    plotLegend([...groups.map(({ name }, color) => ({ name, color })), basePoint]),
    scatterPlot({
      clouds: groups.map(({ dots }, color) => ({
        color,
        x: dots.map(({ metrics }) => metrics.mdd),
        y: dots.map(({ metrics }) => metrics.cagr),
        nameAt: (index) => momentumName(dots[index].momentum),
      })),
      points: [basePoint, ...groups.map(({ name, main }, color) => ({ name: `${name} (기본 설정)`, color, ...at(main) }))],
      guide: at(base),
      format: (value) => rate(value, 1),
      formatTick: (value) => rate(value, 1).replace(".0%", "%"),
      xLabel: "MDD",
      yLabel: "연수익률",
      label: "두 추세 전략의 설정별 MDD와 연수익률",
    }),
    el("p", { class: "hint", text: "점선보다 오른쪽 위에 있으면 리밸런싱만 할 때보다 더 벌고 덜 떨어진 설정입니다." }),
    el("p", { class: "hint", text: `리밸런싱보다 샤프지수가 높은 설정: ${shares}` }),
  );
}

/** 아래로 벗어난 범위를 줄에, 위로 벗어난 범위를 칸에 두고 한 지표를 비교한다. */
function gridCard(measure, combo) {
  const { below: currentBelow, above: currentAbove, check, kind } = combo.rule;
  const { belows, aboves } = bandGrid(combo.rule);
  const results = belows.map((below) =>
    aboves.map((above) => measure({ ...combo, rule: { kind: "band", below, above, check } })),
  );
  const isCurrent = (row, column) => kind === "band" && belows[row] === currentBelow && aboves[column] === currentAbove;

  const table = el("div", {});
  const render = () => {
    const values = results.map((row) => row.map((metrics) => metrics[metric]));
    const known = values.flat().filter((value) => !Number.isNaN(value));
    const [low, high] = [Math.min(...known), Math.max(...known)];
    const cell = (value, isMarked) => {
      const node = el("span", { class: `heat${isMarked ? " heat--current" : ""}`, text: FORMATS[metric](value) });
      if (high > low && !Number.isNaN(value)) {
        node.classList.add("heat--positive");
        node.style.setProperty("--heat", `${Math.round(((value - low) / (high - low)) * MAX_HEAT)}%`);
      }
      return node;
    };
    table.replaceChildren(
      dataTable(
        ["아래로 \\ 위로", ...aboves.map((above) => `+${above}%`)],
        belows.map((below, row) => ({ cells: [`-${below}%`, ...values[row].map((value, column) => cell(value, isCurrent(row, column)))] })),
        "아래와 위의 범위를 따로 바꾼 비교",
      ),
    );
  };
  render();
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "아래와 위의 범위 비교" }), help("리밸런싱 범위")),
    segmented(SORTS, metric, "비교할 지표", (code) => {
      metric = code;
      render();
    }),
    table,
    el("p", {
      class: "hint",
      text:
        `${CHECKS.find(({ code }) => code === check).name} 기준입니다. 색이 진할수록 결과가 좋습니다.` +
        (kind === "band" ? " 테두리가 있는 칸이 지금 규칙입니다." : ""),
    }),
    el("p", { class: "hint", text: "칸 사이의 차이가 작으면 우연일 수 있으므로, 가장 좋은 한 칸보다 주변까지 고르게 좋은 범위를 보세요." }),
  );
}

function listCard(measure, combo) {
  const isFollowing = combo.momentum.kind !== "off";
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "리밸런싱 규칙 비교" }), help("리밸런싱")),
    dataTable(
      ["규칙", ...RESULT_HEADS],
      rulesToCompare(combo.rule).map((rule) => {
        const metrics = measure({ ...combo, rule });
        const [name, check] = ruleParts(rule);
        const isCurrent = ruleName(rule) === ruleName(combo.rule);
        return { isCurrent, cells: [[name, ...[check, isCurrent && "지금 규칙"].filter(Boolean).map(small)], ...resultCells(metrics)] };
      }),
      "리밸런싱 규칙 비교",
    ),
    el("p", { class: "hint", text: "주기는 평균 얼마 만에 한 번 리밸런싱했는지입니다." }),
    isFollowing && el("p", { class: "hint", text: "추세 전략으로 목표 비중이 달라진 달에는 어떤 규칙이든 새 목표에 맞춥니다." }),
  );
}

/** 추세 전략을 쓰지 않을 때와 나란히 두어 효과가 있는지 볼 수 있게 한다. */
function momentumCard(measure, combo) {
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "추세 전략 비교" }), help("추세 전략")),
    dataTable(
      ["전략", ...RESULT_HEADS],
      momentumsToCompare(combo.momentum).map((momentum) => {
        const metrics = measure({ ...combo, momentum });
        const isCurrent = momentumName(momentum) === momentumName(combo.momentum);
        return { isCurrent, cells: [[momentum.kind === "off" ? "쓰지 않음" : momentumParts(momentum)[0], isCurrent && small("지금 전략")], ...resultCells(metrics)] };
      }),
      "추세 전략 비교",
    ),
    el("p", { class: "hint", text: "기간을 뺀 나머지는 계산기의 추세 전략 설정을 씁니다. 거래가 잦으므로 매매 비용도 넣고 비교해 보세요." }),
  );
}
