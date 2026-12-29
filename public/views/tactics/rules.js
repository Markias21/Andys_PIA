/** 전술 › 규칙: 같은 비중에 여러 리밸런싱 규칙과 추세 전략을 적용한 결과. */

import { CHECKS, SORTS, bandGrid, comboName, evaluate, momentumName, momentumParts, momentumsToCompare, ruleName, ruleParts, rulesToCompare } from "../../core/tactics.js";
import { card, el, help } from "../../ui.js";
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

/** 다른 화면에 다녀와도 고른 지표를 유지한다. */
let metric = SORTS[0].code;

export function rulesScreen(data, tools) {
  const combo = tools.currentCombo();
  const body = el("div", { class: "stack" });
  const render = () => body.replaceChildren(gridCard(data, tools, combo), listCard(data, tools, combo), momentumCard(data, tools, combo));
  render();
  return [
    card(
      el("div", { class: "card__title" }, el("h2", { text: "비교할 조합" }), help("세 가지 기준")),
      el("p", { class: "tactics-mix", text: comboName(combo) }),
      scenarioPicker(tools, render),
      el("p", { class: "hint" }, "비중과 지금 규칙은 ", el("a", { class: "text-link", href: "#/tactics/calc", text: "계산기" }), "에서 바꿉니다."),
    ),
    body,
  ];
}

/** 아래로 벗어난 범위를 줄에, 위로 벗어난 범위를 칸에 두고 한 지표를 비교한다. */
function gridCard(data, tools, combo) {
  const { below: currentBelow, above: currentAbove, check, kind } = combo.rule;
  const { belows, aboves } = bandGrid(combo.rule);
  const results = belows.map((below) =>
    aboves.map((above) => evaluate(data, { ...combo, rule: { kind: "band", below, above, check } }, tools.currentScenario()).metrics),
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

function listCard(data, tools, combo) {
  const isFollowing = combo.momentum.kind !== "off";
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "리밸런싱 규칙 비교" }), help("리밸런싱")),
    dataTable(
      ["규칙", ...RESULT_HEADS],
      rulesToCompare(combo.rule).map((rule) => {
        const { metrics } = evaluate(data, { ...combo, rule }, tools.currentScenario());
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
function momentumCard(data, tools, combo) {
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "추세 전략 비교" }), help("추세 전략")),
    dataTable(
      ["전략", ...RESULT_HEADS],
      momentumsToCompare(combo.momentum).map((momentum) => {
        const { metrics } = evaluate(data, { ...combo, momentum }, tools.currentScenario());
        const isCurrent = momentumName(momentum) === momentumName(combo.momentum);
        return { isCurrent, cells: [[momentum.kind === "off" ? "쓰지 않음" : momentumParts(momentum)[0], isCurrent && small("지금 전략")], ...resultCells(metrics)] };
      }),
      "추세 전략 비교",
    ),
    el("p", { class: "hint", text: "기간을 뺀 나머지는 계산기의 추세 전략 설정을 씁니다. 거래가 잦으므로 매매 비용도 넣고 비교해 보세요." }),
  );
}
