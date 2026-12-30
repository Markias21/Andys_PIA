/** 전술 메뉴의 데이터 읽기, 조합 저장, 전체 조합 계산. 조합은 이 기기에만 저장한다. */

import { ApiError } from "./core/errors.js";
import { DEFAULT_COMBO, SCENARIOS, WITHOUT_MOMENTUM, comboKey, engineInput, isSameCombo, parseCombo, settleSpare } from "./core/tactics.js";

const DATA_URL = "./data/tactics.json";
const STORAGE_KEY = "pia-tactics";
const FAILED = 0;
const DEFAULT_SCENARIO = "krw"; // 한국에서 투자하므로 원화 기준을 먼저 보여준다

/** 지금 조합을 포함해 한 그래프에 겹쳐 그리는 색의 수. 비교 대상은 지워도 다른 것의 색이 바뀌지 않는다. */
const COLOR_COUNT = 5;
export const MAX_COMPARED = COLOR_COUNT - 1;

/* ── 데이터 ─────────────────────────────────────────────────── */

let loading = null;

/** 월별 수익률. 한 번만 읽고, 실패하면 다음에 다시 시도한다. */
export function loadTactics() {
  loading ??= fetchData().catch((failure) => {
    loading = null;
    throw failure;
  });
  return loading;
}

async function fetchData() {
  let response;
  try {
    response = await fetch(DATA_URL);
  } catch {
    throw new ApiError(FAILED, "백테스트 데이터를 받지 못했습니다. 인터넷 연결을 확인해 주세요.");
  }
  if (!response.ok) throw new ApiError(response.status, "백테스트 데이터를 받지 못했습니다.");
  return response.json();
}

/* ── 조합 ───────────────────────────────────────────────────── */

/** 비교 대상의 color 는 1 부터다. 0 은 지금 조합이 쓴다. */
let state = readState();

/** 저장한 값이 망가졌거나 예전 모양이면 쓸 수 있는 것만 남긴다. */
function readState() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    // 읽지 못하면 기본값으로 시작한다.
  }
  const colors = new Set();
  const compared = (Array.isArray(saved?.compared) ? saved.compared : []).flatMap((item) => {
    const { combo } = parseCombo(item?.combo);
    const isUsable = combo && Number.isInteger(item.color) && item.color >= 1 && item.color < COLOR_COUNT && !colors.has(item.color);
    if (!isUsable) return [];
    colors.add(item.color);
    return [{ combo, color: item.color }];
  });
  return {
    current: parseCombo(saved?.current).combo ?? DEFAULT_COMBO,
    compared,
    scenario: SCENARIOS.find(({ code }) => code === saved?.scenario)?.code ?? DEFAULT_SCENARIO,
  };
}

function update(changes) {
  state = { ...state, ...changes };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 저장 공간을 쓸 수 없어도 앱을 닫을 때까지는 그대로 쓸 수 있다.
  }
}

export const currentCombo = () => state.current;
export const comparedCombos = () => state.compared;
/** 화면을 옮겨도 고른 기준이 유지된다. */
export const currentScenario = () => state.scenario;

export function setCurrentCombo(combo) {
  update({ current: settleSpare(combo) });
}

export function setScenario(scenario) {
  update({ scenario });
}

/** @returns {string} 결과를 알리는 문구 */
export function addCompared(combo) {
  if (state.compared.some((item) => isSameCombo(item.combo, combo))) return "이미 비교 대상에 있습니다.";
  if (state.compared.length >= MAX_COMPARED) return `비교 대상은 ${MAX_COMPARED}개까지 저장할 수 있습니다.`;
  const used = new Set(state.compared.map(({ color }) => color));
  const color = Array.from({ length: MAX_COMPARED }, (_, index) => index + 1).find((candidate) => !used.has(candidate));
  update({ compared: [...state.compared, { combo, color }] });
  return "비교 대상에 저장했습니다.";
}

export function removeCompared(color) {
  update({ compared: state.compared.filter((item) => item.color !== color) });
}

/** 그래프에 함께 그릴 조합. 지금 조합과 같은 비교 대상은 한 번만 그린다. */
export function combosToDraw() {
  return [{ combo: state.current, color: 0 }, ...state.compared.filter(({ combo }) => !isSameCombo(combo, state.current))];
}

/* ── 전체 조합 ──────────────────────────────────────────────── */

const MAX_CACHED_SCANS = 6; // 기준 세 가지씩 두 설정
const scans = new Map();
let worker = null;
let lastId = 0;
const waiting = new Map();

/**
 * 비중을 뺀 설정(지수, 환 노출, 규칙, 비용)으로 5% 단위의 모든 조합을 계산한다.
 * @param {(progress: number) => void} onProgress 0 에서 1 사이
 * @returns {Promise<Record<string, Float64Array>>} 지표별 배열. weightGrid() 와 같은 순서다.
 */
export const scanAll = (combo, scenario, onProgress) =>
  scanOnce(`mixes ${scenario} ${comboKey({ ...combo, weights: [] })}`, (data) => engineInput(data, combo, scenario), onProgress);

/** 추세 전략을 뺀 설정(비중 포함)으로 momentumGrid() 의 모든 설정을 계산한다. 결과는 momentumGrid() 와 같은 순서다. */
export function scanAllMomentums(combo, scenario, onProgress) {
  const base = { ...combo, momentum: WITHOUT_MOMENTUM };
  return scanOnce(
    `momentums ${scenario} ${comboKey(base)}`,
    (data) => ({ ...engineInput(data, base, scenario), weights: combo.weights }),
    onProgress,
  );
}

async function scanOnce(key, inputOf, onProgress) {
  const data = await loadTactics();
  if (!scans.has(key)) {
    if (scans.size >= MAX_CACHED_SCANS) scans.delete(scans.keys().next().value);
    const scan = { listeners: new Set(), result: null };
    scan.result = requestScan(inputOf(data), (progress) => scan.listeners.forEach((listener) => listener(progress)));
    scan.result.catch(() => scans.delete(key));
    scans.set(key, scan);
  }
  const { listeners, result } = scans.get(key);
  listeners.add(onProgress);
  try {
    return await result;
  } finally {
    listeners.delete(onProgress);
  }
}

function requestScan(input, onProgress) {
  worker ??= startWorker();
  return new Promise((resolve, reject) => {
    waiting.set(++lastId, { resolve, reject, onProgress });
    worker.postMessage({ id: lastId, ...input });
  });
}

function startWorker() {
  const started = new Worker(new URL("./tacticsWorker.js", import.meta.url), { type: "module" });
  started.onmessage = ({ data: { id, progress, results } }) => {
    if (!results) return waiting.get(id).onProgress(progress);
    waiting.get(id).resolve(results);
    waiting.delete(id);
  };
  started.onerror = () => {
    for (const { reject } of waiting.values()) reject(new ApiError(FAILED, "전체 조합을 계산하지 못했습니다. 다시 시도해 주세요."));
    waiting.clear();
    started.terminate();
    worker = null;
  };
  return started;
}
