/** 5% 단위의 모든 조합이나 추세 전략의 모든 설정을 화면과 다른 스레드에서 계산한다. 화면이 멈추지 않게 하고 진행률을 알린다. */

import { MOMENTUM_METRICS, SCAN_METRICS, scanMixes, scanMomentums, weightGrid } from "./core/backtest.js";
import { engineMomentum, momentumGrid } from "./core/tactics.js";

const PROGRESS_STEPS = 50;
const PERCENT = 100;

/** weights 가 있으면 그 비중(%)에 추세 전략의 모든 설정을, 없으면 모든 비중에 options 를 적용한다. */
function jobOf({ panel, options, weights }) {
  if (!weights) {
    const mixes = weightGrid();
    return { count: mixes.length, metrics: SCAN_METRICS, scan: (...range) => scanMixes(panel, mixes, options, ...range) };
  }
  const settings = momentumGrid(weights[0]).map((momentum) => (momentum.kind === "off" ? null : engineMomentum(momentum)));
  const shares = weights.map((weight) => weight / PERCENT);
  return {
    count: settings.length,
    metrics: MOMENTUM_METRICS,
    scan: (...range) => scanMomentums(panel, shares, settings, options, ...range),
  };
}

self.onmessage = ({ data: { id, ...input } }) => {
  const { count, metrics, scan } = jobOf(input);
  const results = Object.fromEntries(metrics.map((key) => [key, new Float64Array(count)]));
  const size = Math.ceil(count / PROGRESS_STEPS);
  for (let from = 0; from < count; from += size) {
    const to = Math.min(from + size, count);
    scan(results, from, to);
    self.postMessage({ id, progress: to / count });
  }
  self.postMessage({ id, results });
};
