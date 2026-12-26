/** 5% 단위의 모든 조합을 화면과 다른 스레드에서 계산한다. 화면이 멈추지 않게 하고 진행률을 알린다. */

import { SCAN_METRICS, scanMixes, weightGrid } from "./core/backtest.js";

const PROGRESS_STEPS = 50;

self.onmessage = ({ data: { id, panel, options } }) => {
  const mixes = weightGrid();
  const results = Object.fromEntries(SCAN_METRICS.map((key) => [key, new Float64Array(mixes.length)]));
  const size = Math.ceil(mixes.length / PROGRESS_STEPS);
  for (let from = 0; from < mixes.length; from += size) {
    const to = Math.min(from + size, mixes.length);
    scanMixes(panel, mixes, options, results, from, to);
    self.postMessage({ id, progress: to / mixes.length });
  }
  self.postMessage({ id, results });
};
