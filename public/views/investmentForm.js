/** 투자 만들기와 수정: 이름, 자산군별 목표 비중, 이탈 기준. */

import { ZERO, compare, isDecimal, sum } from "../core/decimal.js";
import { DEFAULT_CAUTION_PCT, DEFAULT_WARNING_PCT, MAX_ASSET_CLASSES } from "../core/validate.js";
import { el, field, form, help, numberInput, pageHead, plainNumber } from "../ui.js";

const FULL_RATIO = "100";
const emptyRow = () => ({ id: null, name: "", targetRatio: "" });

/** @param {object | null} investment 없으면 새 투자 */
export function investmentFormView(investment, { onSubmit, onDelete }) {
  const rows = investment
    ? investment.classes.map((item) => ({
        id: item.id,
        name: item.name,
        targetRatio: plainNumber(item.targetRatio),
      }))
    : [emptyRow(), emptyRow()];

  const name = el("input", {
    type: "text",
    value: investment?.name ?? "",
    placeholder: "예: 장기 투자",
    maxLength: 40,
    required: true,
  });
  const caution = numberInput({ value: plainNumber(investment?.cautionPct ?? DEFAULT_CAUTION_PCT) });
  const warning = numberInput({ value: plainNumber(investment?.warningPct ?? DEFAULT_WARNING_PCT) });
  const rowsBox = el("div", {});
  const totalBox = el("p", { class: "ratio-total", "aria-live": "polite" });
  const addButton = el("button", {
    class: "btn btn--secondary btn--sm",
    type: "button",
    text: "+ 자산군 추가",
    onclick: () => {
      rows.push(emptyRow());
      renderRows();
    },
  });

  function renderTotal() {
    const total = sum(rows.map((row) => (isDecimal(row.targetRatio) ? row.targetRatio : ZERO)));
    const isFull = compare(total, FULL_RATIO) === 0;
    totalBox.classList.toggle("ratio-total--bad", !isFull);
    totalBox.textContent = `합계 ${plainNumber(total)}%${isFull ? "" : " (100%가 되어야 합니다)"}`;
  }

  function renderRows() {
    rowsBox.replaceChildren(...rows.map(classRow));
    addButton.disabled = rows.length >= MAX_ASSET_CLASSES;
    renderTotal();
  }

  function classRow(row, index) {
    const label = `${index + 1}번째 자산군`;
    return el(
      "div",
      { class: "class-row" },
      el("input", {
        type: "text",
        value: row.name,
        placeholder: "예: 주식",
        maxLength: 30,
        required: true,
        "aria-label": `${label} 이름`,
        oninput: (event) => {
          row.name = event.target.value;
        },
      }),
      numberInput({
        value: row.targetRatio,
        placeholder: "%",
        "aria-label": `${label} 목표 비중(%)`,
        oninput: (event) => {
          row.targetRatio = event.target.value.trim();
          renderTotal();
        },
      }),
      el("button", {
        class: "btn btn--icon",
        type: "button",
        text: "✕",
        "aria-label": `${label} 삭제`,
        disabled: rows.length === 1,
        onclick: () => {
          rows.splice(index, 1);
          renderRows();
        },
      }),
    );
  }

  renderRows();
  return el(
    "div",
    {},
    pageHead(investment ? "투자 수정" : "투자 만들기"),
    el(
      "div",
      { class: "card" },
      form(
        {
          submitText: investment ? "저장" : "만들고 자산 담기",
          cancelHref: investment ? `#/investments/${investment.id}` : "#/investments",
          onSubmit: () =>
            onSubmit({
              name: name.value,
              classes: rows,
              cautionPct: caution.value.trim(),
              warningPct: warning.value.trim(),
            }),
        },
        field("투자 이름", name),
        el(
          "div",
          { class: "field" },
          el("div", { class: "field__label" }, el("span", { text: "자산군과 목표 비중 (%)" }), help("자산군")),
          rowsBox,
          addButton,
          totalBox,
          investment &&
            el("p", { class: "hint", text: "자산군을 지우면 담긴 자산은 투자에서 빠지고 계좌에는 그대로 남습니다." }),
        ),
        el(
          "div",
          { class: "field-pair" },
          field("주의 기준 (%)", caution, { term: "이탈 기준" }),
          field("경고 기준 (%)", warning, { term: "이탈 기준" }),
        ),
      ),
    ),
    investment &&
      el("button", {
        class: "btn btn--danger btn--block",
        type: "button",
        text: "투자 삭제",
        onclick: onDelete,
      }),
  );
}
