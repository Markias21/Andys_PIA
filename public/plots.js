/** 전술 메뉴의 그래프. 외부 라이브러리 없이 SVG 로 그린다. 글자와 점은 찌그러지지 않도록 SVG 밖에 둔다. */

import { seriesColor, svgElement } from "./chart.js";
import { el } from "./ui.js";

const SIZE = 100; // 그림 좌표. 실제 크기는 화면에 맞춰 늘어난다.
const MAX_YEAR_LABELS = 5;
const YEAR_STEPS = [1, 2, 5, 10, 20];
const TICK_COUNT = 4;
const MAX_FINE_LOG_TICKS = 6;

/* ── 눈금 ───────────────────────────────────────────────────── */

/** 1, 2, 5 단위로 떨어지는 눈금. 양 끝 눈금이 값을 모두 감싼다. */
export function niceTicks(low, high) {
  const span = high - low || Math.abs(high) || 1;
  const power = 10 ** Math.floor(Math.log10(span / TICK_COUNT));
  const step = [1, 2, 5, 10].map((unit) => unit * power).find((candidate) => span / candidate <= TICK_COUNT);
  const first = Math.floor(low / step + 1e-9);
  const last = Math.ceil(high / step - 1e-9);
  return Array.from({ length: Math.max(last - first, 1) + 1 }, (_, index) => (first + index) * step);
}

/** 로그 축의 눈금. 범위가 넓으면 10배마다, 좁으면 1, 2, 5 마다 긋는다. */
export function logTicks(low, high) {
  const ticksOf = (units) => {
    const ticks = [];
    for (let power = Math.floor(Math.log10(low)); power <= Math.ceil(Math.log10(high)); power++) {
      for (const unit of units) ticks.push(unit * 10 ** power);
    }
    return ticks.filter((tick) => tick >= low && tick <= high);
  };
  const fine = ticksOf([1, 2, 5]);
  return fine.length <= MAX_FINE_LOG_TICKS ? fine : ticksOf([1]);
}

/** 1월의 위치에 붙이는 연도. */
function yearLabels(months) {
  const years = months.length / 12;
  const step = YEAR_STEPS.find((candidate) => years / candidate <= MAX_YEAR_LABELS) ?? YEAR_STEPS.at(-1);
  return months.flatMap((month, index) => {
    const [year, number] = month.split("-").map(Number);
    return number === 1 && year % step === 0 ? [{ text: String(year), at: (index / (months.length - 1)) * SIZE }] : [];
  });
}

/* ── 틀 ─────────────────────────────────────────────────────── */

/** 축, 격자, 설명 상자가 있는 빈 그래프. yTicks 와 xTicks 는 {text, at} 이고 at 은 왼쪽 위에서부터의 % 다. */
function frame({ yTicks, xTicks, label }) {
  const svg = svgElement("svg", { viewBox: `0 0 ${SIZE} ${SIZE}`, preserveAspectRatio: "none", "aria-hidden": "true" });
  for (const { at } of yTicks) svg.append(svgElement("line", { class: "plot__grid", x1: 0, x2: SIZE, y1: at, y2: at }));
  const tooltip = el("div", { class: "plot__tooltip", hidden: true });
  const area = el("div", { class: "plot__area", tabIndex: 0, role: "img", "aria-label": label }, svg, tooltip);
  const root = el(
    "div",
    { class: "plot" },
    el("div", { class: "plot__y" }, yTicks.map(({ text, at }) => place(el("span", { text }), { top: at }))),
    area,
    el("div", { class: "plot__x" }, xTicks.map(({ text, at }) => place(el("span", { text }), { left: at }))),
  );
  return { root, area, svg, tooltip };
}

function place(node, position) {
  for (const [side, at] of Object.entries(position)) node.style[side] = `${at}%`;
  return node;
}

/** 설명 상자의 내용. 값을 앞에 두고 색은 짧은 선으로 보여준다. */
function fillTooltip(tooltip, title, rows) {
  tooltip.replaceChildren(
    el("div", { class: "plot__tooltip-title", text: title }),
    ...rows.map(({ color, value, name }) => {
      const key = color !== undefined && el("span", { class: "plot__key" });
      if (key) key.style.background = seriesColor(color);
      return el("div", { class: "plot__tooltip-row" }, key, el("strong", { text: value }), el("span", { text: name }));
    }),
  );
}

/** 가리키는 곳을 가리지 않도록 반대쪽에 붙인다. */
function dockTooltip(tooltip, at) {
  tooltip.style.left = at < SIZE / 2 ? "auto" : "4px";
  tooltip.style.right = at < SIZE / 2 ? "4px" : "auto";
}

/** 가로로 고르게 놓인 점을 손가락, 마우스, 좌우 화살표로 옮겨 다닌다. onPoint(null) 은 떠났다는 뜻이다. */
function followIndex(area, count, onPoint) {
  let current = count - 1;
  const move = (index) => {
    current = Math.min(count - 1, Math.max(0, index));
    onPoint(current);
  };
  const follow = (event) => {
    const bounds = area.getBoundingClientRect();
    move(Math.round(((event.clientX - bounds.left) / bounds.width) * (count - 1)));
  };
  area.addEventListener("pointerdown", follow);
  area.addEventListener("pointermove", follow);
  area.addEventListener("pointerleave", () => onPoint(null));
  area.addEventListener("focus", () => move(current));
  area.addEventListener("blur", () => onPoint(null));
  onArrow(area, (step) => move(current + step));
}

function onArrow(area, onStep) {
  area.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    onStep(step);
  });
}

/** 월별 그래프에 세로선과 설명 상자를 붙인다. */
function addCursor({ area, tooltip }, months, rowsAt) {
  const cursor = el("div", { class: "plot__cursor", hidden: true });
  area.append(cursor);
  followIndex(area, months.length, (index) => {
    cursor.hidden = tooltip.hidden = index === null;
    if (index === null) return;
    const at = (index / (months.length - 1)) * SIZE;
    place(cursor, { left: at });
    dockTooltip(tooltip, at);
    fillTooltip(tooltip, months[index], rowsAt(index));
  });
}

const coordinate = (value) => value.toFixed(2);

/** @typedef {(value: number) => string} Format format 은 설명 상자의 값, formatTick 은 축의 눈금에 쓴다 */

/* ── 그래프 ─────────────────────────────────────────────────── */

/**
 * 월별 값을 여러 선으로 그린다.
 * @param {{months: string[], series: {name: string, color: number, values: ArrayLike<number>}[],
 *          isLog?: boolean, format: Format, formatTick?: Format, label: string}} options
 */
export function linesPlot({ months, series, isLog = false, format, formatTick = format, label }) {
  let [low, high] = [Infinity, -Infinity];
  for (const { values } of series) {
    for (const value of values) [low, high] = [Math.min(low, value), Math.max(high, value)];
  }
  const ticks = isLog ? logTicks(low, high) : niceTicks(low, high);
  if (!isLog) [low, high] = [ticks[0], ticks.at(-1)];
  const scale = isLog ? Math.log : (value) => value;
  const y = (value) => SIZE - ((scale(value) - scale(low)) / (scale(high) - scale(low))) * SIZE;

  const parts = frame({ yTicks: ticks.map((tick) => ({ text: formatTick(tick), at: y(tick) })), xTicks: yearLabels(months), label });
  const x = (index) => (index / (months.length - 1)) * SIZE;
  // 지금 조합(첫 번째)이 비교 대상에 가려지지 않게 마지막에 그린다.
  for (const { color, values } of [...series].reverse()) {
    const points = Array.from(values, (value, index) => `${coordinate(x(index))},${coordinate(y(value))}`);
    parts.svg.append(svgElement("path", { class: "plot__line", d: `M${points.join("L")}`, stroke: seriesColor(color) }));
  }
  addCursor(parts, months, (index) => series.map(({ name, color, values }) => ({ color, name, value: format(values[index]) })));
  return parts.root;
}

/**
 * 합이 1 인 비중을 쌓아 그린다. 첫 번째 층이 가장 아래다.
 * @param {{months: string[], layers: {name: string, color: number, values: ArrayLike<number>}[], noteAt: (index: number) => string,
 *          format: Format, formatTick: Format, label: string}} options noteAt 은 설명 상자의 달 옆에 덧붙일 말
 */
export function stackPlot({ months, layers, noteAt, format, formatTick, label }) {
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const parts = frame({ yTicks: ticks.map((tick) => ({ text: formatTick(tick), at: SIZE - tick * SIZE })), xTicks: yearLabels(months), label });
  let base = months.map(() => 0);
  for (const { color, values } of layers) {
    const top = base.map((value, index) => value + values[index]);
    const point = (value, index) => `${coordinate((index / (months.length - 1)) * SIZE)},${coordinate(SIZE - value * SIZE)}`;
    const outline = [...top.map(point), ...base.map(point).reverse()];
    parts.svg.append(svgElement("path", { class: "plot__layer", d: `M${outline.join("L")}Z`, fill: seriesColor(color) }));
    base = top;
  }
  addCursor(
    parts,
    months.map((month, index) => month + noteAt(index)),
    (index) => [...layers].reverse().map(({ name, color, values }) => ({ color, name, value: format(values[index]) })),
  );
  return parts.root;
}

const BAR_WIDTH = 8;
const BAR_GAP = 2;
const GROUP_GAP = 8;
const BAR_RADIUS = 3;
const BAR_HEIGHT = 200;
const LABEL_WIDTH = 34; // 연도 글자가 겹치지 않는 너비

/**
 * 연도별 막대. 해가 많아 가로로 밀어서 보며, 처음에는 최근을 보여준다.
 * @param {{groups: string[], series: {name: string, color: number, values: number[]}[], format: Format, formatTick: Format, label: string}} options
 */
export function barsPlot({ groups, series, format, formatTick, label }) {
  const all = series.flatMap(({ values }) => values);
  const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all));
  const [low, high] = [ticks[0], ticks.at(-1)];
  const at = (value) => ((high - value) / (high - low)) * SIZE;
  const y = (value) => (at(value) / SIZE) * BAR_HEIGHT;
  const groupWidth = series.length * (BAR_WIDTH + BAR_GAP) - BAR_GAP + GROUP_GAP;
  const width = groups.length * groupWidth;
  const every = Math.ceil(LABEL_WIDTH / groupWidth);

  const { root, area, svg, tooltip } = frame({
    yTicks: ticks.map((tick) => ({ text: formatTick(tick), at: at(tick) })),
    xTicks: groups.flatMap((text, index) => (index % every === 0 ? [{ text, at: ((index + 0.5) / groups.length) * SIZE }] : [])),
    label,
  });
  svg.setAttribute("viewBox", `0 0 ${width} ${BAR_HEIGHT}`);
  for (const line of svg.querySelectorAll("line")) {
    line.setAttribute("x2", width);
    for (const side of ["y1", "y2"]) line.setAttribute(side, (line.getAttribute(side) / SIZE) * BAR_HEIGHT);
  }
  const band = svgElement("rect", { class: "plot__band", width: groupWidth, height: BAR_HEIGHT, y: 0, visibility: "hidden" });
  svg.append(band);
  groups.forEach((_, group) =>
    series.forEach(({ color, values }, index) => {
      const left = group * groupWidth + GROUP_GAP / 2 + index * (BAR_WIDTH + BAR_GAP);
      svg.append(svgElement("path", { d: barPath(left, y(0), y(values[group])), fill: seriesColor(color) }));
    }),
  );

  // 설명 상자와 세로축은 그대로 두고 막대만 민다.
  const scroller = el("div", { class: "plot__scroller" });
  const wide = el("div", { class: "plot__wide" }, area, root.querySelector(".plot__x"));
  wide.style.width = `max(100%, ${width}px)`; // 넓은 화면에서는 막대를 늘려 채운다
  scroller.append(wide);
  root.append(scroller, tooltip);
  requestAnimationFrame(() => {
    scroller.scrollLeft = scroller.scrollWidth;
  });

  const centerOf = (group) => ((group + 0.5) / groups.length) * area.clientWidth;
  const show = (group) => {
    tooltip.hidden = group === null;
    band.setAttribute("visibility", group === null ? "hidden" : "visible");
    if (group === null) return;
    band.setAttribute("x", group * groupWidth);
    dockTooltip(tooltip, ((centerOf(group) - scroller.scrollLeft) / scroller.clientWidth) * SIZE);
    fillTooltip(tooltip, `${groups[group]}년`, series.map(({ name, color, values }) => ({ color, name, value: format(values[group]) })));
  };
  let current = groups.length - 1;
  const follow = (event) => {
    const bounds = area.getBoundingClientRect();
    current = Math.min(groups.length - 1, Math.max(0, Math.floor(((event.clientX - bounds.left) / bounds.width) * groups.length)));
    show(current);
  };
  area.addEventListener("pointerdown", follow);
  area.addEventListener("pointermove", follow);
  area.addEventListener("pointerleave", () => show(null));
  area.addEventListener("focus", () => show(current));
  area.addEventListener("blur", () => show(null));
  onArrow(area, (step) => {
    current = Math.min(groups.length - 1, Math.max(0, current + step));
    scroller.scrollLeft = centerOf(current) - scroller.clientWidth / 2;
    show(current);
  });
  return root;
}

/** 0 쪽은 각지고 값 쪽만 둥근 막대. */
function barPath(left, zero, end) {
  const right = left + BAR_WIDTH;
  const radius = Math.min(BAR_RADIUS, Math.abs(end - zero));
  const inner = end + Math.sign(zero - end) * radius;
  return `M${left},${zero}V${inner}Q${left},${end} ${left + radius},${end}H${right - radius}Q${right},${end} ${right},${inner}V${zero}Z`;
}

const NEAR_POINT_PX = 18; // 이 안에 있으면 배경의 조합보다 내 조합을 먼저 가리킨다

/**
 * 작은 점이 모인 구름 위에 눈여겨볼 점을 크게 표시한다.
 * @param {{clouds: {x: ArrayLike<number>, y: ArrayLike<number>, nameAt: (index: number) => string, color?: number}[],
 *          points: {name: string, color: number, x: number, y: number}[], guide?: {x: number, y: number}, format: Format, formatTick: Format, xLabel: string, yLabel: string, label: string}} options
 *        색이 없는 구름은 회색이다. guide 를 지나는 가로선과 세로선을 점선으로 긋는다.
 */
export function scatterPlot({ clouds, points, guide, format, formatTick, xLabel, yLabel, label }) {
  const ticksFor = (key) => {
    let [low, high] = [Infinity, -Infinity];
    for (const values of [...clouds.map((cloud) => cloud[key]), points.map((point) => point[key])]) {
      for (const value of values) [low, high] = [Math.min(low, value), Math.max(high, value)];
    }
    return niceTicks(low, high);
  };
  const [xTicks, yTicks] = [ticksFor("x"), ticksFor("y")];
  const x = (value) => ((value - xTicks[0]) / (xTicks.at(-1) - xTicks[0])) * SIZE;
  const y = (value) => SIZE - ((value - yTicks[0]) / (yTicks.at(-1) - yTicks[0])) * SIZE;

  const { root, area, svg, tooltip } = frame({
    yTicks: yTicks.map((tick) => ({ text: formatTick(tick), at: y(tick) })),
    xTicks: xTicks.map((tick) => ({ text: formatTick(tick), at: x(tick) })),
    label,
  });
  // 점이 만 개가 넘으므로 길이가 거의 없는 선을 모아 한 번에 그린다.
  for (const cloud of clouds) {
    const dots = Array.from(cloud.x, (value, index) => `M${coordinate(x(value))},${coordinate(y(cloud.y[index]))}h0.01`);
    const path = svgElement("path", { class: "plot__cloud", d: dots.join("") });
    if (cloud.color !== undefined) {
      path.classList.add("plot__cloud--colored");
      path.style.stroke = seriesColor(cloud.color);
    }
    svg.append(path);
  }
  if (guide) {
    svg.append(svgElement("line", { class: "plot__guide", x1: 0, x2: SIZE, y1: y(guide.y), y2: y(guide.y) }));
    svg.append(svgElement("line", { class: "plot__guide", x1: x(guide.x), x2: x(guide.x), y1: 0, y2: SIZE }));
  }
  for (const point of [...points].reverse()) {
    const dot = place(el("div", { class: "plot__dot" }), { left: x(point.x), top: y(point.y) });
    dot.style.background = seriesColor(point.color);
    area.append(dot);
  }
  const target = el("div", { class: "plot__target", hidden: true });
  area.append(target);

  const show = (spot) => {
    tooltip.hidden = target.hidden = spot === null;
    if (spot === null) return;
    place(target, { left: x(spot.x), top: y(spot.y) });
    dockTooltip(tooltip, x(spot.x));
    fillTooltip(tooltip, spot.name, [
      { color: spot.color, value: format(spot.y), name: yLabel },
      { value: format(spot.x), name: xLabel },
    ]);
  };
  const follow = (event) => {
    const bounds = area.getBoundingClientRect();
    const distance = (valueX, valueY) =>
      Math.hypot((x(valueX) / SIZE) * bounds.width - (event.clientX - bounds.left), (y(valueY) / SIZE) * bounds.height - (event.clientY - bounds.top));
    const mine = points.find((point) => distance(point.x, point.y) <= NEAR_POINT_PX);
    if (mine) return show(mine);
    let [nearest, best] = [null, Infinity];
    for (const cloud of clouds) {
      for (let index = 0; index < cloud.x.length; index++) {
        const candidate = distance(cloud.x[index], cloud.y[index]);
        if (candidate < best) [nearest, best] = [{ cloud, index }, candidate];
      }
    }
    const { cloud, index } = nearest;
    show({ name: cloud.nameAt(index), color: cloud.color, x: cloud.x[index], y: cloud.y[index] });
  };
  area.addEventListener("pointerdown", follow);
  area.addEventListener("pointermove", follow);
  area.addEventListener("pointerleave", () => show(null));
  let current = 0;
  area.addEventListener("focus", () => show(points[current]));
  area.addEventListener("blur", () => show(null));
  onArrow(area, (step) => {
    current = (current + step + points.length) % points.length;
    show(points[current]);
  });
  return el("div", {}, el("p", { class: "plot__axis-name", text: `세로: ${yLabel} · 가로: ${xLabel}` }), root);
}

/** 선과 점의 색이 무엇인지. */
export function plotLegend(items) {
  return el(
    "div",
    { class: "plot-legend" },
    items.map(({ name, color }) => {
      const swatch = el("span", { class: "legend__swatch" });
      swatch.style.background = seriesColor(color);
      return el("span", { class: "plot-legend__item" }, swatch, name);
    }),
  );
}
