/** 전술 › 탐색 › 추세 전략: 지금 비중에 추세 전략의 모든 설정을 적용해 조건에 맞는 것을 순위대로 보여준다. */

import {
  LOOKBACKS,
  MOMENTUM_SORTS,
  SCENARIOS,
  WITHOUT_MOMENTUM,
  comboName,
  findMomentums,
  momentumGrid,
  momentumParts,
} from "../../core/tactics.js";
import { card, el, field, help, messageOf, numberInput, selectInput } from "../../ui.js";
import { dataTable, isPercent, openInCalculator, rate, ratio, scanBox, scenarioPicker, small } from "./shared.js";

const PAGE = 20;

/** 다른 화면에 다녀와도 조건을 다시 넣지 않게 한다. 앱을 닫으면 처음으로 돌아간다. */
const conditions = {
  lookbacks: [1, LOOKBACKS.length],
  maxLoss: 25,
  maxTrades: 2,
  sort: MOMENTUM_SORTS[0].code,
  isSteady: true,
  isEveryScenario: false,
};

export function momentumSearch(tools) {
  const combo = tools.currentCombo();
  const settings = momentumGrid(combo.weights[0]);
  const base = comboName({ ...combo, momentum: WITHOUT_MOMENTUM });
  if (settings.length === 1) {
    return [card("추세 전략 순위", el("p", { class: "hint", text: "지금 조합에는 주식이 없어 추세 전략을 적용할 수 없습니다. 계산기에서 비중을 바꿔 주세요." }))];
  }

  const problem = el("p", { class: "form-error", role: "alert" });
  const list = el("div", {});
  let results = null; // 계산한 기준만 담는다. 첫 번째가 순위를 매기는 기준이다
  let shown = PAGE;

  function render() {
    if (results === null) return;
    const { lookbacks, maxLoss, maxTrades } = conditions;
    const isOrdered = lookbacks[0] <= lookbacks[1];
    const isValid = [maxLoss, maxTrades].every(isPercent) && isOrdered;
    problem.textContent = isValid ? "" : isOrdered ? "조건은 0에서 100 사이의 숫자로 넣어 주세요." : "가장 짧은 기간은 가장 긴 기간보다 길 수 없습니다.";
    list.hidden = !isValid;
    if (!isValid) return;

    const [ranking] = results;
    const found = findMomentums(settings, { ...conditions, maxLoss: Number(maxLoss), maxTrades: Number(maxTrades) }, ranking, results);
    const row = (index, name) => ({
      isCurrent: index === 0,
      cells: [
        name,
        rate(ranking.cagr[index]),
        ratio(ranking.sharpe[index]),
        rate(ranking.mdd[index], 1),
        `${ranking.trades[index].toFixed(1)}회`,
        `${ratio(ranking.firstSharpe[index])} / ${ratio(ranking.secondSharpe[index])}`,
      ],
    });
    list.replaceChildren(
      el("p", { class: "ratio-total", role: "status", text: `${(settings.length - 1).toLocaleString()}개 중 ${found.length.toLocaleString()}개` }),
      dataTable(
        ["설정", "연수익률", "샤프지수", "MDD", "한 해 거래", "앞 / 뒤 샤프"],
        [
          row(0, "쓰지 않음"),
          ...found.slice(0, shown).map((index, rank) => {
            const [name, detail] = momentumParts(settings[index]);
            return row(index, [
              el("span", { class: "rank" }, `${rank + 1}. `, openInCalculator(tools, { ...combo, momentum: settings[index] }, name)),
              small(detail),
            ]);
          }),
        ],
        "조건에 맞는 추세 전략",
      ),
      found.length === 0 && el("p", { class: "hint", text: "조건에 맞는 설정이 없습니다. 조건을 넓혀 보세요." }),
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

  // 설정이 많아 오래 걸리므로 보고 있는 기준만 계산하고, 세 가지 기준이 모두 필요할 때 나머지를 계산한다.
  const scan = scanBox({
    messageOf,
    start: async (onProgress) => {
      results = null;
      const current = tools.currentScenario();
      const others = conditions.isEveryScenario ? SCENARIOS.map(({ code }) => code).filter((code) => code !== current) : [];
      const codes = [current, ...others];
      const progress = codes.map(() => 0);
      return Promise.all(
        codes.map((code, index) =>
          tools.scanAllMomentums(combo, code, (value) => {
            progress[index] = value;
            onProgress(progress.reduce((total, part) => total + part, 0) / progress.length);
          }),
        ),
      );
    },
    onDone: (scanned) => {
      results = scanned;
      refresh();
      return list;
    },
  });

  return [
    card("조건", conditionFields(refresh, scan.restart), problem),
    card(
      "추세 전략 순위",
      scenarioPicker(tools, scan.restart),
      scan.node,
      el("p", { class: "hint", text: "한 번에 많은 설정을 시험하므로 맨 위의 결과는 우연히 잘 맞은 것일 수 있습니다. 비슷한 설정들도 함께 좋은지 확인해 보세요." }),
      el("p", { class: "hint", text: `누르면 계산기에서 엽니다. 비중과 나머지 설정은 계산기의 것을 씁니다: ${base}` }),
    ),
  ];
}

function conditionFields(onChange, onScenarios) {
  const number = (key, label, options) =>
    field(
      label,
      numberInput({
        value: String(conditions[key]),
        oninput: (event) => {
          conditions[key] = event.target.value.trim();
          onChange();
        },
      }),
      options,
    );
  const lookback = (side, label) =>
    field(
      label,
      selectInput(LOOKBACKS, String(conditions.lookbacks[side]), {
        onchange: (event) => {
          conditions.lookbacks[side] = Number(event.target.value);
          onChange();
        },
      }),
    );
  const check = (key, text, onToggle, term) =>
    el(
      "div",
      { class: "field__label" },
      el(
        "label",
        { class: "check" },
        el("input", {
          type: "checkbox",
          checked: conditions[key],
          onchange: (event) => {
            conditions[key] = event.target.checked;
            onToggle();
          },
        }),
        text,
      ),
      term && help(term),
    );
  return el(
    "div",
    {},
    el("div", { class: "field-pair" }, lookback(0, "가장 짧은 기간"), lookback(1, "가장 긴 기간")),
    el(
      "div",
      { class: "field-pair" },
      number("maxLoss", "최대 하락률 (%)", { term: "MDD" }),
      number("maxTrades", "한 해 거래 (회 이하)", { term: "거래 줄이기" }),
    ),
    field(
      "정렬 기준",
      selectInput(MOMENTUM_SORTS, conditions.sort, {
        onchange: (event) => {
          conditions.sort = event.target.value;
          onChange();
        },
      }),
    ),
    check("isSteady", "앞뒤 기간 모두 쓰지 않을 때보다 좋은 것만", onChange, "앞뒤 기간 확인"),
    check("isEveryScenario", "세 가지 기준 모두에서 조건을 만족하는 것만", onScenarios),
  );
}
