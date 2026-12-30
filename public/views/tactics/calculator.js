/** 전술 › 계산기: 비중과 규칙을 바꾸면 바로 다시 계산하고, 여러 조합을 저장해 비교한다. */

import { ASSETS } from "../../core/backtest.js";
import { isDecimal, subtract, sum } from "../../core/decimal.js";
import {
  ASSET_LABELS,
  BANDS,
  CHECKS,
  EXPOSURES,
  EXPOSURE_LABELS,
  PRESETS,
  RULE_KINDS,
  SCENARIOS,
  STOCK_INDEXES,
  TRADE_LIMITS,
  comboName,
  evaluate,
  leastTotal,
  parseCombo,
  totalRule,
  weightsText,
} from "../../core/tactics.js";
import { card, el, field, help, numberInput, selectInput, toast } from "../../ui.js";
import { momentumFields } from "./momentum.js";
import { COMPARE_HEADS, compareCells, dataTable, mainMetricsTable, moreMetricsTable, scenarioPicker, swatch } from "./shared.js";
import { spareCard } from "./spare.js";

const CUSTOM = "custom";
const HALF = "half";

export function calculatorScreen(data, tools) {
  // 입력 중인 값은 문자열 그대로 두고, 올바를 때만 지금 조합으로 저장한다.
  const draft = structuredClone(tools.currentCombo());
  const problem = el("p", { class: "form-error", role: "alert" });
  const results = el("div", {});
  const compared = el("div", {});
  const spare = el("div", { class: "stack" });
  const total = el("p", { class: "ratio-total", "aria-live": "polite" });

  function recalculate() {
    renderTotal(total, draft);
    const parsed = parseCombo(draft);
    problem.textContent = parsed.problem ?? "";
    results.hidden = spare.hidden = parsed.combo === null;
    if (parsed.combo === null) return;
    tools.setCurrentCombo(parsed.combo);
    const isOpen = results.querySelector("details")?.open ?? false;
    const evaluations = SCENARIOS.map(({ code }) => evaluate(data, parsed.combo, code));
    results.replaceChildren(
      mainMetricsTable(evaluations),
      el("details", { class: "more", open: isOpen }, el("summary", { text: "자세한 지표" }), moreMetricsTable(evaluations)),
      el("button", {
        class: "btn btn--block",
        type: "button",
        text: "비교 대상으로 저장",
        onclick: () => {
          toast(tools.addCompared(parsed.combo));
          renderCompared();
        },
      }),
    );
    spare.replaceChildren(...[spareCard(data, tools, parsed.combo)].filter(Boolean));
    renderCompared();
  }

  function renderCompared() {
    const items = tools.combosToDraw();
    const isEmpty = tools.comparedCombos().length === 0;
    compared.replaceChildren(
      isEmpty
        ? el("p", { class: "hint", text: "조합을 저장하면 지금 조합과 나란히 비교하고, 그래프에도 겹쳐 그립니다." })
        : el(
            "div",
            {},
            scenarioPicker(tools, renderCompared),
            dataTable(
              ["조합", ...COMPARE_HEADS, ""],
              items.map(({ combo, color }) => ({
                isCurrent: color === 0,
                cells: [
                  el("span", { class: "combo-name" }, swatch(color), color === 0 ? `지금: ${comboName(combo)}` : comboName(combo)),
                  ...compareCells(evaluate(data, combo, tools.currentScenario()).metrics),
                  color !== 0 && removeButton(combo, color),
                ],
              })),
              "저장한 조합 비교",
            ),
          ),
      // 지금 조합과 같은 비교 대상은 표에 따로 나오지 않으므로 여기서 지운다.
      ...tools
        .comparedCombos()
        .filter(({ color }) => !items.some((item) => item.color === color))
        .map(({ combo, color }) =>
          el("p", { class: "hint combo-name" }, "지금 조합은 비교 대상에 저장되어 있습니다.", removeButton(combo, color)),
        ),
    );
  }

  function removeButton(combo, color) {
    return el("button", {
      class: "btn btn--ghost btn--sm",
      type: "button",
      text: "삭제",
      "aria-label": `${comboName(combo)} 비교 대상에서 삭제`,
      onclick: () => {
        tools.removeCompared(color);
        renderCompared();
      },
    });
  }

  recalculate();
  return [
    card(
      "비중",
      weightFields(draft, total, recalculate),
      ruleFields(draft, recalculate),
      momentumFields(draft, recalculate),
      exposureFields(draft, recalculate),
      problem,
    ),
    card(el("div", { class: "card__title" }, el("h2", { text: "계산 결과" }), help("세 가지 기준")), results),
    spare,
    card("조합 비교", compared),
  ];
}

/** 합계가 맞는지와, 남은 비중을 어디에 쓰는지 알려준다. */
function renderTotal(total, { weights, momentum }) {
  const texts = weights.map(String);
  const value = texts.every(isDecimal) ? Number(sum(texts)) : null;
  const isAllowed = value !== null && value >= Number(leastTotal(momentum)) && value <= 100;
  total.classList.toggle("ratio-total--bad", !isAllowed);
  if (value === null) total.textContent = "합계를 계산할 수 없습니다";
  else if (!isAllowed) total.textContent = `합계 ${value}% (${totalRule(momentum)})`;
  else total.textContent = value === 100 ? "합계 100%" : `합계 ${value}% (남은 ${Number(subtract("100", sum(texts)))}%는 1위 자산에)`;
}

function weightFields(draft, total, onChange) {
  const inputs = ASSETS.map((asset, index) =>
    numberInput({
      value: String(draft.weights[index]),
      oninput: (event) => {
        draft.weights[index] = event.target.value.trim();
        refresh();
      },
    }),
  );
  const presets = selectInput(presetOptions(), presetOf(draft), {
    onchange: (event) => {
      if (event.target.value === CUSTOM) return;
      draft.weights = [...PRESETS[event.target.value].weights];
      inputs.forEach((input, index) => {
        input.value = String(draft.weights[index]);
      });
      refresh();
    },
  });

  function refresh() {
    presets.value = presetOf(draft);
    onChange();
  }

  return el(
    "div",
    {},
    field("프리셋", presets),
    el("div", { class: "weight-grid" }, ASSETS.map((asset, index) => field(`${ASSET_LABELS[asset]} (%)`, inputs[index]))),
    total,
    field(
      "주식 지수",
      selectInput(STOCK_INDEXES, draft.stock, {
        onchange: (event) => {
          draft.stock = event.target.value;
          onChange();
        },
      }),
      { term: "주식 지수" },
    ),
  );
}

const presetOptions = () => [{ code: CUSTOM, label: "직접 입력" }, ...PRESETS.map(({ weights }, index) => ({ code: String(index), label: weightsText(weights) }))];

function presetOf({ weights }) {
  const index = PRESETS.findIndex((preset) => weightsText(preset.weights) === weightsText(weights));
  return index === -1 ? CUSTOM : String(index);
}

/** 목표보다 아래로 벗어날 때와 위로 벗어날 때의 범위를 따로 고른다. */
const SIDES = [
  { key: "below", label: "아래로 벗어난 범위", sign: "-" },
  { key: "above", label: "위로 벗어난 범위", sign: "+" },
];

function ruleFields(draft, onChange) {
  const { rule } = draft;
  const bandBox = el("div", {});

  function renderBand() {
    bandBox.replaceChildren(
      ...(rule.kind === "band"
        ? [
            el("div", { class: "field-pair" }, SIDES.map((side) => bandField(rule, side, onChange))),
            field(
              "확인 시점",
              selectInput(CHECKS, rule.check, {
                onchange: (event) => {
                  rule.check = event.target.value;
                  onChange();
                },
              }),
            ),
          ]
        : []),
    );
  }

  renderBand();
  return el(
    "div",
    {},
    field(
      "리밸런싱 규칙",
      selectInput(RULE_KINDS, rule.kind, {
        onchange: (event) => {
          rule.kind = event.target.value;
          renderBand();
          onChange();
        },
      }),
      { term: "리밸런싱" },
    ),
    bandBox,
    field(
      "한 해 최대 거래",
      selectInput(TRADE_LIMITS, String(draft.maxTrades), {
        onchange: (event) => {
          draft.maxTrades = event.target.value;
          onChange();
        },
      }),
      { hint: "추세 전략의 거래도 함께 셉니다. 한도를 다 쓰면 다음 해 1월에 다시 확인합니다." },
    ),
    field(
      "매매 비용 (%)",
      numberInput({
        value: String(draft.cost),
        oninput: (event) => {
          draft.cost = event.target.value.trim();
          onChange();
        },
      }),
      { hint: "리밸런싱할 때 판 금액과 산 금액에 각각 붙는 비용입니다. 넣지 않으려면 0으로 두세요." },
    ),
  );
}

function bandField(rule, { key, label, sign }, onChange) {
  const customBox = el("div", { class: "field" });
  const renderCustom = (isCustom) =>
    customBox.replaceChildren(
      ...(isCustom
        ? [
            numberInput({
              value: String(rule[key]),
              "aria-label": `${label} 직접 입력 (%)`,
              oninput: (event) => {
                rule[key] = event.target.value.trim();
                onChange();
              },
            }),
          ]
        : []),
    );
  const isListed = BANDS.includes(Number(rule[key]));
  renderCustom(!isListed);
  return el(
    "div",
    {},
    field(
      label,
      selectInput(
        [...BANDS.map((band) => ({ code: String(band), label: `${sign}${band}%` })), { code: CUSTOM, label: "직접 입력 (%)" }],
        isListed ? String(rule[key]) : CUSTOM,
        {
          onchange: (event) => {
            const isCustom = event.target.value === CUSTOM;
            if (!isCustom) rule[key] = Number(event.target.value);
            renderCustom(isCustom);
            onChange();
          },
        },
      ),
      { term: "리밸런싱 범위" },
    ),
    customBox,
  );
}

/** 대부분은 기본값이면 충분하므로 접어 둔다. 원화 기준에만 쓴다. */
function exposureFields(draft, onChange) {
  return el(
    "details",
    { class: "field" },
    el("summary", { text: "원화 기준의 환 노출" }),
    el("p", { class: "field__label" }, "환노출과 환헤지", help("환노출과 환헤지")),
    ASSETS.map((asset) => exposureField(asset, draft, onChange)),
  );
}

function exposureField(asset, draft, onChange) {
  const kinds = EXPOSURES[asset];
  const isMixable = kinds.includes("usd") && kinds.includes("hedged");
  const shares = () => draft.exposure[asset];
  const choiceOf = () => {
    const single = kinds.find((kind) => shares()[kind] === 100);
    if (single) return single;
    return isMixable && shares().usd === 50 && shares().hedged === 50 ? HALF : CUSTOM;
  };
  const customBox = el("div", {});

  function renderCustom(choice) {
    customBox.replaceChildren(
      ...(choice === CUSTOM
        ? [
            el(
              "div",
              { class: "weight-grid" },
              kinds.map((kind) =>
                field(
                  `${EXPOSURE_LABELS[kind]} (%)`,
                  numberInput({
                    value: String(shares()[kind] ?? 0),
                    oninput: (event) => {
                      draft.exposure[asset] = { ...shares(), [kind]: event.target.value.trim() };
                      onChange();
                    },
                  }),
                ),
              ),
            ),
          ]
        : []),
    );
  }

  renderCustom(choiceOf());
  return el(
    "div",
    {},
    field(
      ASSET_LABELS[asset],
      selectInput(
        [
          ...kinds.map((kind) => ({ code: kind, label: EXPOSURE_LABELS[kind] })),
          ...(isMixable ? [{ code: HALF, label: "환노출 50% + 환헤지 50%" }] : []),
          { code: CUSTOM, label: "직접 입력" },
        ],
        choiceOf(),
        {
          onchange: (event) => {
            const choice = event.target.value;
            if (choice === HALF) draft.exposure[asset] = { usd: 50, hedged: 50 };
            else if (choice !== CUSTOM) draft.exposure[asset] = { [choice]: 100 };
            renderCustom(choice);
            onChange();
          },
        },
      ),
    ),
    customBox,
  );
}
