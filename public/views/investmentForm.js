/** 투자 만들기와 수정: 종류, 이름, 사용하는 계좌. 패시브는 자산군별 목표 비중과 이탈 기준도 정한다. */

import { ZERO, compare, isDecimal, subtract, sum } from "../core/decimal.js";
import { INVESTMENT_KINDS } from "../core/investments.js";
import { EXPECTED_RETURNS, guessExpectedReturn } from "../core/placement.js";
import { DEFAULT_RANK_SHIFT_PCT, RANK_ROLES, guessRankRole, leastTargetTotal, rankLabel } from "../core/ranking.js";
import { DEFAULT_CASH_LIMIT_PCT, DEFAULT_CAUTION_PCT, DEFAULT_WARNING_PCT, MAX_ASSET_CLASSES } from "../core/validate.js";
import { el, field, form, help, numberInput, pageHead, plainNumber, selectInput } from "../ui.js";

const FULL_RATIO = "100";
const AUTO = "";
const NO_ROLE = "none";
const newRow = (name = "", targetRatio = "") => ({ id: null, name, targetRatio, expectedReturn: null, rankRole: AUTO });

const TARGET_MODES = [
  { isRanked: false, label: "정한 비중 그대로", hint: "정한 비중에서 벗어나면 리밸런싱합니다." },
  { isRanked: true, label: "강한 자산에 더하기", hint: "주식, 금, 국채 10년 중 최근에 가장 강한 자산을 늘립니다. 순위는 매달 초에 다시 정하고 알립니다." },
];
/** 새 투자에서 '강한 자산에 더하기' 를 고르면 채워 두는 비중 */
const RANKED_EXAMPLE = [["주식", "50"], ["금", "15"], ["국채 10년", "15"], ["단기채", "10"]];

/**
 * @param {object | null} investment 없으면 새 투자
 * @param {object[]} accounts 모든 계좌
 */
export function investmentFormView(investment, accounts, { onSubmit, onDelete }) {
  let kind = investment?.kind ?? INVESTMENT_KINDS[0].code;
  const accountIds = new Set(investment?.accounts.map((account) => account.id));
  const rows = investment
    ? investment.classes.map((item) => ({
        id: item.id,
        name: item.name,
        targetRatio: plainNumber(item.baseRatio),
        expectedReturn: item.expectedReturnChoice,
        rankRole: investment.rank === null ? AUTO : (item.rankRole ?? NO_ROLE),
      }))
    : [newRow(), newRow()];
  let isRanked = (investment?.rank ?? null) !== null;

  const name = el("input", {
    type: "text",
    value: investment?.name ?? "",
    placeholder: "예: 장기 투자",
    maxLength: 40,
    required: true,
  });
  const caution = rangeInputs(investment?.cautionPct ?? DEFAULT_CAUTION_PCT);
  const warning = rangeInputs(investment?.warningPct ?? DEFAULT_WARNING_PCT);
  const cashLimit = numberInput({ value: plainNumber(investment?.cash?.limitPct ?? DEFAULT_CASH_LIMIT_PCT) });
  const rankShift = numberInput({ value: plainNumber(investment?.rank?.shiftPct ?? DEFAULT_RANK_SHIFT_PCT), oninput: () => renderTotal() });
  const modeBox = el("div", { class: "field" });
  const rolesBox = el("div", {});
  const rowsBox = el("div", {});
  const returnsBox = el("div", {});
  const totalBox = el("p", { class: "ratio-total", "aria-live": "polite" });
  const addButton = el("button", {
    class: "btn btn--secondary btn--sm",
    type: "button",
    text: "+ 자산군 추가",
    onclick: () => {
      rows.push(newRow());
      renderRows();
    },
  });

  function renderTotal() {
    const total = sum(rows.map((row) => (isDecimal(row.targetRatio) ? row.targetRatio : ZERO)));
    const shiftText = rankShift.value.trim();
    const least = leastTargetTotal(isRanked && isDecimal(shiftText) ? shiftText : null);
    const isAllowed = compare(total, FULL_RATIO) <= 0 && compare(total, least) >= 0;
    const allowed = compare(least, FULL_RATIO) === 0 ? "100%가 되어야" : `${plainNumber(least)}%에서 100% 사이여야`;
    const spare = subtract(FULL_RATIO, total);
    const note = !isAllowed ? ` (${allowed} 합니다)` : compare(spare, ZERO) > 0 ? ` (남은 ${plainNumber(spare)}%는 1위 자산에)` : "";
    totalBox.classList.toggle("ratio-total--bad", !isAllowed);
    totalBox.textContent = `합계 ${plainNumber(total)}%${note}`;
  }

  function renderRows() {
    rowsBox.replaceChildren(...rows.map(classRow));
    addButton.disabled = rows.length >= MAX_ASSET_CLASSES;
    renderTotal();
    renderNamed();
  }

  /** 자산군의 이름이 바뀌면 함께 바뀌는 칸 */
  function renderNamed() {
    renderReturns();
    renderRoles();
  }

  function renderMode() {
    const selected = TARGET_MODES.find((mode) => mode.isRanked === isRanked);
    modeBox.replaceChildren(
      el("div", { class: "field__label" }, el("span", { text: "목표 비중을 쓰는 방식" }), help("강한 자산에 더하기")),
      el(
        "div",
        { class: "segmented" },
        TARGET_MODES.map((mode) =>
          el("button", {
            class: `segmented__item${mode === selected ? " segmented__item--on" : ""}`,
            type: "button",
            text: mode.label,
            "aria-pressed": String(mode === selected),
            onclick: () => {
              isRanked = mode.isRanked;
              const isBlank = rows.every((row) => row.name.trim() === "" && row.targetRatio === "");
              if (isRanked && isBlank) rows.splice(0, rows.length, ...RANKED_EXAMPLE.map((example) => newRow(...example)));
              renderMode();
              renderRows();
            },
          }),
        ),
      ),
      el("p", { class: "hint", text: selected.hint }),
    );
  }

  /** 순위에서 어느 자산군이 주식, 금, 국채 10년인지. 이름으로 짐작한 값이 맞으면 손대지 않아도 된다. */
  function renderRoles() {
    const named = rows.filter((row) => row.name.trim() !== "");
    const guessed = (row) => {
      const role = guessRankRole(row.name);
      return role === null ? "비교 안 함" : rankLabel(role);
    };
    rolesBox.replaceChildren(
      ...(isRanked
        ? [
            field("강한 자산에 더하는 폭 (%p)", rankShift, {
              hint: "비중을 이 폭만큼 덜 채워도 됩니다. 남은 비중을 1위에 먼저 넣고, 모자란 만큼만 꼴찌에서 뺍니다.",
            }),
            el(
              "details",
              { class: "field" },
              el("summary", { text: "순위에서 맡는 자산" }),
              el("p", { class: "hint", text: "순위는 S&P 500, 국내 금값, 한국 국채 10년의 ETF 가격으로 정합니다. 이와 다른 자산을 넣으면 순위가 실제와 어긋날 수 있습니다." }),
              named.map((row) =>
                field(
                  row.name,
                  selectInput([{ code: AUTO, label: `자동 (${guessed(row)})` }, ...RANK_ROLES, { code: NO_ROLE, label: "비교 안 함" }], row.rankRole, {
                    onchange: (event) => {
                      row.rankRole = event.target.value;
                    },
                  }),
                ),
              ),
            ),
          ]
        : []),
    );
  }

  /** 대부분은 이름으로 짐작한 값이면 충분하므로 접어 둔다. */
  function renderReturns() {
    const labelOf = (code) => EXPECTED_RETURNS.find((item) => item.code === code).label;
    returnsBox.replaceChildren(
      ...rows
        .filter((row) => row.name.trim() !== "")
        .map((row) =>
          field(
            row.name,
            selectInput(
              [{ code: AUTO, label: `자동 (${labelOf(guessExpectedReturn(row.name))})` }, ...EXPECTED_RETURNS],
              row.expectedReturn ?? AUTO,
              {
                onchange: (event) => {
                  row.expectedReturn = event.target.value || null;
                },
              },
            ),
          ),
        ),
    );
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
          renderNamed();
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

  const passiveFields = [
    modeBox,
    el(
      "div",
      { class: "field" },
      el("div", { class: "field__label" }, el("span", { text: "자산군과 목표 비중 (%)" }), help("자산군")),
      rowsBox,
      addButton,
      totalBox,
      el("p", { class: "hint", text: "현금은 자동으로 들어가므로 만들지 않아도 됩니다." }),
      investment &&
        el("p", { class: "hint", text: "자산군을 지우면 거기 넣은 자산은 자산군을 다시 정해야 합니다." }),
    ),
    rolesBox,
    rangeFields("경고 기준", warning),
    rangeFields("주의 기준", caution),
    field("현금 알림 기준 (%)", cashLimit, { term: "현금" }),
    el(
      "details",
      { class: "field" },
      el("summary", { text: "자산군별 기대 수익 (ISA에 담을 순서)" }),
      el("p", { class: "hint", text: "기대 수익이 높고 세금이 붙는 자산군을 ISA와 연금 계좌에 먼저 담습니다. 목표 비중은 바뀌지 않습니다." }),
      returnsBox,
    ),
  ];
  const passiveBox = el("div", {});
  const kindBox = el("div", { class: "field" });

  /** 종류는 만들 때만 고른다. 액티브에는 자산군이 없어 나중에 바꾸면 분류가 모두 사라지기 때문이다. */
  function renderKind() {
    const selected = INVESTMENT_KINDS.find((item) => item.code === kind);
    kindBox.replaceChildren(
      el("div", { class: "field__label" }, el("span", { text: "투자의 종류" }), help("패시브와 액티브")),
      investment
        ? el("p", { text: selected.label })
        : el(
            "div",
            { class: "segmented" },
            INVESTMENT_KINDS.map(({ code, label }) =>
              el("button", {
                class: `segmented__item${code === kind ? " segmented__item--on" : ""}`,
                type: "button",
                text: label,
                "aria-pressed": String(code === kind),
                onclick: () => {
                  kind = code;
                  renderKind();
                },
              }),
            ),
          ),
      el("p", { class: "hint", text: selected.hint }),
    );
    passiveBox.replaceChildren(...(kind === "passive" ? passiveFields : []));
  }

  function accountCheck(account) {
    const isElsewhere = account.investmentId !== null && !accountIds.has(account.id);
    return el(
      "label",
      { class: "check" },
      el("input", {
        type: "checkbox",
        checked: accountIds.has(account.id),
        disabled: isElsewhere,
        onchange: (event) => {
          if (event.target.checked) accountIds.add(account.id);
          else accountIds.delete(account.id);
        },
      }),
      isElsewhere ? `${account.name} (다른 투자에 등록됨)` : account.name,
    );
  }

  renderMode();
  renderRows();
  renderKind();
  return el(
    "div",
    {},
    pageHead(investment ? "투자 수정" : "투자 만들기"),
    el(
      "div",
      { class: "card" },
      form(
        {
          submitText: investment ? "저장" : "만들기",
          cancelHref: investment ? `#/investments/${investment.id}` : "#/investments",
          onSubmit: () =>
            onSubmit({
              name: name.value,
              kind,
              accountIds: [...accountIds],
              rankShiftPct: isRanked ? rankShift.value.trim() : null,
              classes: rows.map((row) => ({ ...row, rankRole: row.rankRole === AUTO ? guessRankRole(row.name) : row.rankRole })),
              cautionPct: rangeValue(caution),
              warningPct: rangeValue(warning),
              cashLimitPct: cashLimit.value.trim(),
            }),
        },
        kindBox,
        field("투자 이름", name),
        el(
          "div",
          { class: "field" },
          el("div", { class: "field__label" }, el("span", { text: "사용하는 계좌" })),
          accounts.length === 0
            ? el("a", { class: "notice", href: "#/accounts/new", text: "먼저 계좌를 추가해 주세요." })
            : accounts.map(accountCheck),
          el("p", { class: "hint", text: "계좌 하나는 투자 하나에만 등록할 수 있습니다. 빼면 그 계좌의 분류가 지워집니다." }),
        ),
        passiveBox,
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

/* ── 이탈 기준. 목표보다 아래로 벗어날 때와 위로 벗어날 때를 따로 넣는다 ── */

const rangeInputs = ({ below, above }) => ({
  below: numberInput({ value: plainNumber(below) }),
  above: numberInput({ value: plainNumber(above) }),
});

const rangeValue = ({ below, above }) => ({ below: below.value.trim(), above: above.value.trim() });

const rangeFields = (label, { below, above }) =>
  el(
    "div",
    { class: "field-pair" },
    field(`${label}: 아래로 (%)`, below, { term: "이탈 기준" }),
    field(`${label}: 위로 (%)`, above, { term: "이탈 기준" }),
  );
