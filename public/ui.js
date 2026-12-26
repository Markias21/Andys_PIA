/** DOM 생성과 숫자 표기를 위한 작은 도우미들. */

import { BASE_CURRENCY, inCurrency } from "./core/currency.js";
import { ApiError } from "./core/errors.js";
import { GLOSSARY } from "./glossary.js";

const UNKNOWN = "확인 필요";
const TOAST_MS = 2600;

const wonFormat = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 0 });
const amountFormat = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 });
const quantityFormat = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 6 });
// 브라우저의 타임존에 암묵적으로 기대지 않도록 한국 시간으로 고정해 표시한다.
const dateTimeFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/**
 * el("div", {class: "card"}, "내용")
 * 속성 이름이 on 으로 시작하면 이벤트 리스너로 등록한다.
 */
export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === "class") {
      node.className = value;
    } else if (key === "text") {
      node.textContent = value;
    } else if (key in node) {
      node[key] = value;
    } else {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/* ── 숫자 표기 ──────────────────────────────────────────────── */

/** 원화 금액. 환율을 몰라 계산하지 못한 값(null)은 숫자 대신 그 사실을 적는다. */
export function money(value) {
  return value === null ? UNKNOWN : `${wonFormat.format(Number(value))}원`;
}

export function moneyIn(value, currency) {
  return currency === BASE_CURRENCY
    ? money(value)
    : inCurrency(amountFormat.format(Number(value)), currency);
}

/** 금현물은 1g 단위로 거래한다. */
export function quantityIn(value, accountKind) {
  return `${quantityFormat.format(Number(value))}${accountKind === "gold" ? "g" : "주"}`;
}

export function percent(value) {
  return `${Number(value).toFixed(2)}%`;
}

export function dateTime(value) {
  return dateTimeFormat.format(new Date(value));
}

/** "2026-12-29" → "12월 29일" */
export function monthDay(date) {
  const [, month, day] = date.split("-").map(Number);
  return `${month}월 ${day}일`;
}

/** 입력칸에 넣을 값. "60.00" → "60" */
export function plainNumber(value) {
  const text = String(value);
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

/* ── 알림과 설명 ────────────────────────────────────────────── */

let toastTimer = null;

export function toast(message) {
  const node = document.getElementById("toast");
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    node.hidden = true;
  }, TOAST_MS);
}

export function messageOf(failure) {
  return failure instanceof ApiError ? failure.message : "문제가 생겼습니다. 다시 시도해 주세요.";
}

/** 용어 옆에 붙는 물음표 단추. 누르면 설명이 뜬다. */
export function help(term) {
  return el("button", {
    class: "help",
    type: "button",
    text: "?",
    "aria-label": `${term} 설명 보기`,
    onclick: () => openHelp(term),
  });
}

function openHelp(term) {
  const dialog = el("dialog", { class: "dialog", onclose: () => dialog.remove() });
  dialog.append(
    el("h2", { text: term }),
    ...GLOSSARY[term].map((text) => el("p", { text })),
    el("button", { class: "btn btn--block", type: "button", text: "확인", onclick: () => dialog.close() }),
  );
  document.body.append(dialog);
  dialog.showModal();
}

/* ── 화면 조각 ──────────────────────────────────────────────── */

export function pageHead(title, ...actions) {
  return el("div", { class: "page-head" }, el("h1", { text: title }), el("div", { class: "page-head__actions" }, actions));
}

export function backLink(href, text) {
  return el("a", { class: "back-link", href, text: `← ${text}` });
}

export function linkButton(href, text, variant = "") {
  return el("a", { class: `btn ${variant}`, href, text });
}

export function card(title, ...children) {
  const heading = title instanceof Node ? title : el("h2", { class: "card__title", text: title });
  return el("section", { class: "card" }, heading, children);
}

export function emptyState(title, description, action) {
  return el("div", { class: "empty" }, el("h2", { text: title }), el("p", { text: description }), action);
}

const LEVEL_TEXT = { ok: "정상", caution: "주의", warning: "경고", unknown: "확인 필요" };

export function levelBadge(level) {
  return el("span", { class: `badge badge--${level}`, text: LEVEL_TEXT[level] });
}

/* ── 입력 ───────────────────────────────────────────────────── */

let fieldSequence = 0;

export function field(labelText, input, { hint, term } = {}) {
  input.id ||= `field-${++fieldSequence}`;
  return el(
    "div",
    { class: "field" },
    el("div", { class: "field__label" }, el("label", { text: labelText, htmlFor: input.id }), term && help(term)),
    input,
    hint && el("p", { class: "hint", text: hint }),
  );
}

/** 소수 자릿수에 제한이 없도록 number 대신 text 로 받고, 숫자 키패드만 띄운다. */
export function numberInput(attributes) {
  return el("input", { type: "text", inputMode: "decimal", autocomplete: "off", required: true, ...attributes });
}

export function selectInput(options, selected, attributes = {}) {
  return el(
    "select",
    attributes,
    options.map(({ code, label, disabled }) =>
      el("option", { value: code, text: label, selected: code === selected, disabled }),
    ),
  );
}

/** 저장 중 중복 제출을 막고 실패 이유를 보여주는 폼. */
export function form({ submitText, onSubmit, cancelHref }, ...children) {
  const error = el("p", { class: "form-error", role: "alert" });
  const submit = el("button", { class: "btn", type: "submit", text: submitText });
  return el(
    "form",
    {
      onsubmit: async (event) => {
        event.preventDefault();
        error.textContent = "";
        submit.disabled = true;
        try {
          await onSubmit();
        } catch (failure) {
          error.textContent = messageOf(failure);
        } finally {
          submit.disabled = false;
        }
      },
    },
    children,
    error,
    el("div", { class: "btn-row" }, cancelHref && linkButton(cancelHref, "취소", "btn--secondary"), submit),
  );
}
