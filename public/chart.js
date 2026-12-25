/** 자산군 비중 시각화. 외부 라이브러리 없이 SVG 로 그린다. */

const SVG_NS = "http://www.w3.org/2000/svg";

/** 자산군은 최대 10개이므로 색상 슬롯도 10개. 순서는 고정이며 재사용하지 않는다. */
export const SERIES_COUNT = 10;

export function seriesColor(index) {
  return `var(--series-${(index % SERIES_COUNT) + 1})`;
}

function element(tag, attributes) {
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
  const svg = element("svg", {
    width: size,
    height: size,
    viewBox: `0 0 ${size} ${size}`,
    role: "img",
  });

  const total = segments.reduce((sum, item) => sum + item.value, 0);
  const center = size / 2;

  svg.appendChild(
    element("circle", {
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
    const arc = element("circle", {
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
