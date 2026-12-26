/** 자산군 비중 시각화. 외부 라이브러리 없이 SVG 로 그린다. */

const SVG_NS = "http://www.w3.org/2000/svg";

/** 자산군은 최대 10개이므로 색상 슬롯도 10개. 순서는 고정이며 재사용하지 않는다. */
export const SERIES_COUNT = 10;

export function seriesColor(index) {
  return `var(--series-${(index % SERIES_COUNT) + 1})`;
}

export function svgElement(tag, attributes) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) {
    node.setAttribute(key, String(value));
  }
  return node;
}

/**
 * 도넛 차트를 그린다.
 * @param {{label: string, value: number, ratio: number, colorIndex: number}[]} segments
 * @param {{size?: number, thickness?: number, interactive?: boolean}} options
 * @returns {HTMLElement} 위치 기준이 되는 wrapper (툴팁이 이 안에 뜬다)
 */
export function donut(segments, options = {}) {
  const size = options.size ?? 168;
  const thickness = options.thickness ?? Math.max(10, Math.round(size * 0.16));
  const interactive = options.interactive ?? false;

  const wrap = document.createElement("div");
  wrap.className = "donut-wrap";
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;

  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  const svg = svgElement("svg", {
    width: size,
    height: size,
    viewBox: `0 0 ${size} ${size}`,
    role: "img",
  });

  const total = segments.reduce((sum, item) => sum + item.value, 0);
  const center = size / 2;

  svg.appendChild(
    svgElement("circle", {
      cx: center,
      cy: center,
      r: radius,
      fill: "none",
      stroke: "var(--surface-sunken)",
      "stroke-width": thickness,
    }),
  );

  if (total <= 0) {
    wrap.appendChild(svg);
    return wrap;
  }

  const gap = segments.length > 1 ? 2 : 0;
  let offset = 0;
  for (const segment of segments) {
    const length = (segment.value / total) * circumference;
    if (length <= 0) continue;
    const arc = svgElement("circle", {
      cx: center,
      cy: center,
      r: radius,
      fill: "none",
      stroke: seriesColor(segment.colorIndex),
      "stroke-width": thickness,
      "stroke-dasharray": `${Math.max(length - gap, 0.5)} ${circumference}`,
      "stroke-dashoffset": -offset,
      transform: `rotate(-90 ${center} ${center})`,
    });
    if (interactive) attachTooltip(wrap, arc, segment);
    svg.appendChild(arc);
    offset += length;
  }

  wrap.appendChild(svg);
  return wrap;
}

function attachTooltip(wrap, arc, segment) {
  arc.style.cursor = "default";
  const show = (event) => {
    let tooltip = wrap.querySelector(".chart-tooltip");
    if (!tooltip) {
      tooltip = document.createElement("div");
      tooltip.className = "chart-tooltip";
      wrap.appendChild(tooltip);
    }
    tooltip.textContent = `${segment.label} · ${segment.ratio.toFixed(2)}%`;
    const bounds = wrap.getBoundingClientRect();
    tooltip.style.left = `${event.clientX - bounds.left}px`;
    tooltip.style.top = `${event.clientY - bounds.top}px`;
  };
  arc.addEventListener("pointerenter", show);
  arc.addEventListener("pointermove", show);
  arc.addEventListener("pointerleave", () => {
    wrap.querySelector(".chart-tooltip")?.remove();
  });
}

const ALERT_LABEL = { warning: "경고", caution: "주의" };

/**
 * 목표 비중 대비 현재 비중을 한 줄 막대로 보여준다.
 * 막대는 현재 비중, 세로 눈금은 목표 비중.
 * alertLevel 이 "ok" 가 아니면 이름 옆에 경고/주의 배지를 붙인다.
 */
export function gapBar({ name, colorIndex, currentRatio, targetRatio, alertLevel = "ok" }) {
  const row = document.createElement("div");
  row.className = "gap-row";

  const label = document.createElement("div");
  label.className = "gap-row__name";
  const swatch = document.createElement("span");
  swatch.className = "legend__swatch";
  swatch.style.background = seriesColor(colorIndex);
  label.append(swatch, document.createTextNode(name));
  if (alertLevel !== "ok") {
    const badge = document.createElement("span");
    badge.className = `badge badge--${alertLevel}`;
    badge.textContent = ALERT_LABEL[alertLevel];
    label.append(badge);
  }

  const nums = document.createElement("div");
  nums.className = "gap-row__nums";
  nums.textContent = `${currentRatio.toFixed(2)}% / 목표 ${targetRatio.toFixed(2)}%`;

  const track = document.createElement("div");
  track.className = "gap-row__track";
  const fill = document.createElement("div");
  fill.className = "gap-row__fill";
  fill.style.width = `${Math.min(currentRatio, 100)}%`;
  fill.style.background = seriesColor(colorIndex);
  const marker = document.createElement("div");
  marker.className = "gap-row__target";
  marker.style.left = `calc(${Math.min(targetRatio, 100)}% - 1px)`;
  track.append(fill, marker);

  row.append(label, nums, track);
  return row;
}

const LINE_WIDTH = 100; // 그림 좌표. 실제 너비는 화면에 맞춰 늘어난다.
const LINE_HEIGHT = 100;
const LINE_PADDING = 12; // 최고점과 최저점이 테두리에 붙지 않게 한다.

/**
 * 날짜별 값 하나를 선으로 그린다. 값의 변화를 보는 그림이라 세로축은 0 에서 시작하지 않는다.
 * 점과 글자는 그림이 늘어나도 찌그러지지 않도록 SVG 밖에 둔다.
 * 추정값에 닿는 구간은 점선으로 그린다.
 * @param {{date: string, value: object, isEstimate: boolean}[]} points 날짜순, 두 개 이상
 */
export function lineChart(points, { formatValue }) {
  const times = points.map(({ date }) => Date.parse(date));
  const values = points.map(({ value }) => Number(value));
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const x = (time) => ((time - times[0]) / (times.at(-1) - times[0])) * LINE_WIDTH;
  const y = (value) =>
    high === low
      ? LINE_HEIGHT / 2
      : LINE_HEIGHT - LINE_PADDING - ((value - low) / (high - low)) * (LINE_HEIGHT - 2 * LINE_PADDING);
  const spots = points.map((point, index) => ({ ...point, x: x(times[index]), y: y(values[index]) }));

  const line = spots.map((spot) => `${spot.x},${spot.y}`).join(" L");
  const svg = svgElement("svg", {
    viewBox: `0 0 ${LINE_WIDTH} ${LINE_HEIGHT}`,
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });
  svg.append(
    svgElement("path", { class: "line-chart__area", d: `M0,${LINE_HEIGHT} L${line} L${LINE_WIDTH},${LINE_HEIGHT} Z` }),
    ...lineRuns(spots).map((run) =>
      svgElement("path", {
        class: `line-chart__line${run.isEstimate ? " line-chart__line--estimate" : ""}`,
        d: `M${run.spots.map((spot) => `${spot.x},${spot.y}`).join(" L")}`,
      }),
    ),
  );

  const plot = document.createElement("div");
  plot.className = "line-chart__plot";
  plot.tabIndex = 0;
  plot.setAttribute("role", "img");
  const [first, last] = [points[0], points.at(-1)];
  plot.setAttribute(
    "aria-label",
    `${first.date} ${formatValue(first.value)}에서 ${last.date} ${formatValue(last.value)}. 좌우 화살표로 날짜를 옮깁니다.`,
  );
  const cursor = document.createElement("div");
  cursor.className = "line-chart__cursor";
  const dot = document.createElement("div");
  dot.className = "line-chart__dot";
  const tooltip = document.createElement("div");
  tooltip.className = "chart-tooltip";
  plot.append(svg, cursor, dot, tooltip);

  let current = spots.length - 1;
  const point = (index, isActive) => {
    current = index;
    const spot = spots[index];
    for (const node of [cursor, dot, tooltip]) node.style.left = `${spot.x}%`;
    for (const node of [dot, tooltip]) node.style.top = `${spot.y}%`;
    // 양 끝에서 설명이 화면 밖으로 나가지 않게 점의 안쪽으로 붙인다.
    tooltip.style.transform = `translate(${-spot.x}%, -130%)`;
    tooltip.textContent = `${spot.date} · ${formatValue(spot.value)}${spot.isEstimate ? " (추정)" : ""}`;
    cursor.hidden = !isActive;
    tooltip.hidden = !isActive;
  };
  const rest = () => point(spots.length - 1, false);
  const follow = (event) => {
    const bounds = plot.getBoundingClientRect();
    const target = ((event.clientX - bounds.left) / bounds.width) * LINE_WIDTH;
    const distance = (index) => Math.abs(spots[index].x - target);
    point(spots.reduce((best, _, index) => (distance(index) < distance(best) ? index : best), 0), true);
  };
  plot.addEventListener("pointerdown", follow);
  plot.addEventListener("pointermove", follow);
  plot.addEventListener("pointerleave", rest);
  plot.addEventListener("focus", () => point(current, true));
  plot.addEventListener("blur", rest);
  plot.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    point(Math.min(spots.length - 1, Math.max(0, current + step)), true);
  });
  rest();

  const axis = document.createElement("div");
  axis.className = "line-chart__axis";
  for (const { date } of [first, last]) {
    const label = document.createElement("span");
    label.textContent = date;
    axis.append(label);
  }

  const chart = document.createElement("div");
  chart.className = "line-chart";
  chart.append(plot, axis);
  return chart;
}

/** 실선과 점선이 바뀌는 곳에서 선을 나눈다. */
function lineRuns(spots) {
  const runs = [];
  spots.slice(1).forEach((spot, index) => {
    const previous = spots[index];
    const isEstimate = previous.isEstimate || spot.isEstimate;
    if (runs.at(-1)?.isEstimate === isEstimate) runs.at(-1).spots.push(spot);
    else runs.push({ isEstimate, spots: [previous, spot] });
  });
  return runs;
}

/** 도넛 옆에 붙는 범례. 색만으로 구분하지 않도록 항상 함께 그린다. */
export function legend(segments, formatValue) {
  const list = document.createElement("div");
  list.className = "legend";
  for (const segment of segments) {
    const row = document.createElement("div");
    row.className = "legend__row";

    const swatch = document.createElement("span");
    swatch.className = "legend__swatch";
    swatch.style.background = seriesColor(segment.colorIndex);

    const name = document.createElement("span");
    name.className = "legend__name";
    name.textContent = segment.label;

    const value = document.createElement("span");
    value.className = "legend__value";
    value.textContent = formatValue(segment);

    row.append(swatch, name, value);
    list.appendChild(row);
  }
  return list;
}
