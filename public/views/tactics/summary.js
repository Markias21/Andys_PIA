/** 전술 › 요약: 기본 포트폴리오의 핵심 지표와 프리셋 비교. */

import { ASSETS } from "../../core/backtest.js";
import {
  ASSET_LABELS,
  DEFAULT_COMBO,
  PRESETS,
  SCENARIOS,
  STOCK_INDEXES,
  evaluate,
  exposureName,
  ruleName,
  weightsText,
} from "../../core/tactics.js";
import { card, el, help } from "../../ui.js";
import { COMPARE_HEADS, compareCells, dataTable, mainMetricsTable, openInCalculator, scenarioPicker } from "./shared.js";

export function summaryScreen(data, tools) {
  return [baseCard(data, tools), presetCard(data, tools)];
}

function baseCard(data, tools) {
  const { weights, stock, exposure, rule } = DEFAULT_COMBO;
  const mix = ASSETS.map((asset, index) => `${ASSET_LABELS[asset]} ${weights[index]}`).join(" · ");
  const settings =
    `${STOCK_INDEXES.find(({ code }) => code === stock).label}, 리밸런싱 ${ruleName(rule)}. ` +
    `원화 기준의 주식은 ${exposureName(exposure.stock)}, 금은 ${exposureName(exposure.gold)}, 채권과 현금은 원화`;
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "기본 포트폴리오" }), help("세 가지 기준")),
    el("p", { class: "tactics-mix", text: mix }),
    el("p", { class: "hint", text: settings }),
    mainMetricsTable(SCENARIOS.map(({ code }) => evaluate(data, DEFAULT_COMBO, code))),
    el("p", {}, openInCalculator(tools, DEFAULT_COMBO, "계산기에서 열기")),
  );
}

function presetCard(data, tools) {
  const table = el("div", {});
  const render = () =>
    table.replaceChildren(
      dataTable(
        ["비중", ...COMPARE_HEADS],
        PRESETS.map((preset) => ({
          cells: [
            openInCalculator(tools, preset, weightsText(preset.weights)),
            ...compareCells(evaluate(data, preset, tools.currentScenario()).metrics),
          ],
        })),
        "프리셋 비교",
      ),
    );
  render();
  return card(
    "프리셋 비교",
    scenarioPicker(tools, render),
    table,
    el("p", { class: "hint", text: `비중은 ${ASSETS.map((asset) => ASSET_LABELS[asset]).join(" / ")} 순서입니다. 누르면 계산기에서 엽니다.` }),
  );
}
