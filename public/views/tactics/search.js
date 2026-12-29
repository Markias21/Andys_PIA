/** 전술 › 탐색: 5% 단위의 모든 비중이나 추세 전략의 모든 설정에서 조건에 맞는 것을 순위대로 보여준다. */

import { ASSETS, weightGrid } from "../../core/backtest.js";
import { ASSET_LABELS, SCENARIOS, SORTS, comboName, findMixes } from "../../core/tactics.js";
import { card, el, field, messageOf, numberInput, selectInput } from "../../ui.js";
import { momentumSearch } from "./momentumSearch.js";
import { dataTable, isPercent, openInCalculator, rate, ratio, scanBox, scenarioPicker, segmented } from "./shared.js";

const PAGE = 20;
const ALL = [0, 100];
const DEFAULT_RANGES = { stock: [50, 70], gold: [10, 20] };
const ALWAYS_SHOWN = ["stock", "gold"];

/** 다른 화면에 다녀와도 조건을 다시 넣지 않게 한다. 앱을 닫으면 처음으로 돌아간다. */
const conditions = {
  ranges: ASSETS.map((asset) => [...(DEFAULT_RANGES[asset] ?? ALL)]),
  maxLoss: 25,
  sort: SORTS[0].code,
  isEveryScenario: false,
};

const TARGETS = [
  { code: "weights", label: "비중", search: weightSearch },
  { code: "momentum", label: "추세 전략", search: momentumSearch },
];
let target = TARGETS[0].code;

export function searchScreen(data, tools) {
  const body = el("div", { class: "stack" });
  const render = () => body.replaceChildren(...TARGETS.find(({ code }) => code === target).search(tools));
  render();
  return [
    segmented(TARGETS, target, "찾을 것", (code) => {
      target = code;
      render();
    }),
    body,
  ];
}

function weightSearch(tools) {
  const combo = tools.currentCombo();
  const mixes = weightGrid();
  const problem = el("p", { class: "form-error", role: "alert" });
  const list = el("div", {});
  let results = null; // SCENARIOS 와 같은 순서
  let shown = PAGE;

  function render() {
    if (results === null) return;
    const isValid = [conditions.maxLoss, ...conditions.ranges.flat()].every(isPercent);
    problem.textContent = isValid ? "" : "조건은 0에서 100 사이의 숫자로 넣어 주세요.";
    list.hidden = !isValid;
    if (!isValid) return;

    const ranking = results[SCENARIOS.findIndex(({ code }) => code === tools.currentScenario())];
    const { isEveryScenario, ranges, maxLoss, sort } = conditions;
    const found = findMixes(
      mixes,
      { ranges: ranges.map((range) => range.map(Number)), maxLoss: Number(maxLoss), sort },
      ranking,
      isEveryScenario ? results : [ranking],
    );
    list.replaceChildren(
      el("p", { class: "ratio-total", role: "status", text: `${mixes.length.toLocaleString()}개 중 ${found.length.toLocaleString()}개` }),
      found.length === 0
        ? el("p", { class: "hint", text: "조건에 맞는 조합이 없습니다. 범위를 넓혀 보세요." })
        : dataTable(
            ["비중", "연수익률", "샤프지수", "MDD", "변동성"],
            found.slice(0, shown).map((index, rank) => {
              const weights = mixes[index].map((weight) => Math.round(weight * 100));
              return {
                cells: [
                  el("span", { class: "rank" }, `${rank + 1}. `, openInCalculator(tools, { ...combo, weights }, weights.join("/"))),
                  rate(ranking.cagr[index]),
                  ratio(ranking.sharpe[index]),
                  rate(ranking.mdd[index], 1),
                  rate(ranking.volatility[index], 1),
                ],
              };
            }),
            "조건에 맞는 조합",
          ),
      found.length > shown &&
        el("button", {
          class: "btn btn--secondary btn--block",
          type: "button",
          text: "더 보기",
          onclick: () => {
            shown += PAGE;
            render();
          },
        }),
    );
  }
  const refresh = () => {
    shown = PAGE;
    render();
  };

  const scan = scanBox({
    messageOf,
    start: async (onProgress) => {
      const progress = SCENARIOS.map(() => 0);
      const track = (index) => (value) => {
        progress[index] = value;
        onProgress(progress.reduce((total, part) => total + part, 0) / progress.length);
      };
      return Promise.all(SCENARIOS.map(({ code }, index) => tools.scanAll(combo, code, track(index))));
    },
    onDone: (scanned) => {
      results = scanned;
      render();
      return list;
    },
  });

  return [
    card("조건", conditionFields(refresh), problem),
    card(
      "조합 순위",
      scenarioPicker(tools, refresh),
      scan.node,
      el("p", { class: "hint", text: `비중은 ${ASSETS.map((asset) => ASSET_LABELS[asset]).join(" / ")} 순서입니다. 누르면 계산기에서 엽니다.` }),
      el("p", { class: "hint", text: `지수, 환 노출, 규칙, 추세 전략은 계산기의 설정을 씁니다. 지금 조합: ${comboName(combo)}` }),
    ),
  ];
}

function conditionFields(onChange) {
  const rangeField = (asset) => {
    const range = conditions.ranges[ASSETS.indexOf(asset)];
    const input = (side, label) =>
      field(
        `${ASSET_LABELS[asset]} ${label} (%)`,
        numberInput({
          value: String(range[side]),
          oninput: (event) => {
            range[side] = event.target.value.trim();
            onChange();
          },
        }),
      );
    return el("div", { class: "field-pair" }, input(0, "최소"), input(1, "최대"));
  };
  return el(
    "div",
    {},
    ALWAYS_SHOWN.map(rangeField),
    el(
      "details",
      { class: "field" },
      el("summary", { text: "채권과 현금의 범위" }),
      ASSETS.filter((asset) => !ALWAYS_SHOWN.includes(asset)).map(rangeField),
    ),
    el(
      "div",
      { class: "field-pair" },
      field(
        "최대 하락률 (%)",
        numberInput({
          value: String(conditions.maxLoss),
          oninput: (event) => {
            conditions.maxLoss = event.target.value.trim();
            onChange();
          },
        }),
        { term: "MDD" },
      ),
      field(
        "정렬 기준",
        selectInput(SORTS, conditions.sort, {
          onchange: (event) => {
            conditions.sort = event.target.value;
            onChange();
          },
        }),
      ),
    ),
    el(
      "label",
      { class: "check" },
      el("input", {
        type: "checkbox",
        checked: conditions.isEveryScenario,
        onchange: (event) => {
          conditions.isEveryScenario = event.target.checked;
          onChange();
        },
      }),
      "세 가지 기준 모두에서 최대 하락률을 만족하는 조합만",
    ),
  );
}
