/** 강한 자산의 순위와 목표 비중, 순위를 정할 시세 읽기. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { ASSETS } from "../public/core/backtest.js";
import { lastMonth } from "../public/core/dates.js";
import { dec } from "../public/core/decimal.js";
import { guessRankRole, rankMonths, tiltTargets } from "../public/core/ranking.js";
import { DEFAULT_COMBO, engineInput } from "../public/core/tactics.js";
import { REFERENCES, combineGrowths, monthlyGrowths, parseChart } from "../supabase/functions/pia-notify/rankData.js";

const DATA = JSON.parse(readFileSync(new URL("../public/data/tactics.json", import.meta.url)));
const ROLES = ["stock", "gold", "bond10"];

test("순위는 같은 수익률을 넣은 백테스트와 모든 달에서 같다", () => {
  const { panel, options } = engineInput(DATA, { ...DEFAULT_COMBO, momentum: { ...DEFAULT_COMBO.momentum, kind: "rank" } }, "krw");
  const growths = Object.fromEntries(
    ROLES.map((role) => [role, panel.returns.map((returns) => dec((1 + returns[ASSETS.indexOf(role)]).toFixed(12)))]),
  );
  const ranked = rankMonths(panel.months, growths);
  assert.equal(ranked.length, panel.months.length - 11);
  ranked.forEach(({ month, leader, laggard }, index) => {
    const t = index + 11;
    assert.deepEqual([month, leader, laggard], [panel.months[t], ASSETS[options.tilt.strong[t]], ASSETS[options.tilt.weak[t]]]);
  });
});

test("남은 비중을 1위에 먼저 넣고, 모자란 만큼만 꼴찌에서 옮긴다", () => {
  const tilted = (ratios, leader, laggard, shiftPct = "20") =>
    tiltTargets(ratios.map((ratio, index) => ({ targetRatio: dec(ratio), rankRole: ROLES[index] ?? null })), dec(shiftPct), { leader, laggard }).map(Number);
  assert.deepEqual(tilted(["50", "15", "15", "10"], "bond10", "gold"), [50, 5, 35, 10]);
  assert.deepEqual(tilted(["40", "15", "15", "10"], "stock", "gold"), [60, 15, 15, 10]);
  assert.deepEqual(tilted(["60", "10", "20", "10"], "stock", "gold"), [69, 1, 20, 10]); // 꼴찌도 1%는 남긴다
  assert.deepEqual(tilted(["55", "7.5", "20", "10"], "gold", "stock"), [42.5, 27.5, 20, 10]);
  assert.deepEqual(tilted(["50", "15", "15", "10"], "stock", "gold", "25"), [74, 1, 15, 10]);
  assert.deepEqual(tilted(["60", "0.5", "29.5", "10"], "stock", "gold"), [60, 0.5, 29.5, 10]);
  assert.deepEqual(tilted(["50", "15", "15", "10"], "gold", "stock", "25"), [35, 40, 15, 10]);
});

test("자산군의 이름으로 순위에서 맡을 자산을 짐작한다", () => {
  const guesses = { 주식: "stock", "미국 S&P500": "stock", 금: "gold", 금현물: "gold", "국채 10년": "bond10", 채권: "bond10", 단기채: null, "국고채 3년": null, 예금: null, 리츠: null };
  for (const [name, role] of Object.entries(guesses)) assert.equal(guessRankRole(name), role, name);
});

test("지난달은 해가 바뀌어도 맞게 구한다", () => {
  assert.deepEqual([lastMonth("2027-01-01"), lastMonth("2026-12-31"), lastMonth("2026-03-31")], ["2026-12", "2026-11", "2026-02"]);
});

const seconds = (date) => Date.parse(`${date}T00:00:00Z`) / 1000; // 한국 장이 열리는 9시
const chart = (closes, dividends = {}) => ({
  chart: {
    result: [
      {
        timestamp: closes.map(([date]) => seconds(date)),
        indicators: { quote: [{ close: closes.map(([, close]) => close) }] },
        events: { dividends: Object.fromEntries(Object.entries(dividends).map(([date, amount]) => [seconds(date), { date: seconds(date), amount }])) },
      },
    ],
  },
});

test("월말 종가로 계산하고, 그달에 준 분배금을 더하며, 아직 끝나지 않은 달은 쓰지 않는다", () => {
  const parsed = parseChart(
    chart([["2026-10-30", 1000], ["2026-11-27", 990], ["2026-11-30", null], ["2026-12-14", 940], ["2026-12-30", 950], ["2027-01-04", 500]], { "2026-12-14": 49.5 }),
  );
  const growths = monthlyGrowths(parsed, "2026-12");
  assert.deepEqual([...growths].map(([month, growth]) => [month, Number(growth)]), [["2026-11", 0.99], ["2026-12", Number((999.5 / 990).toFixed(12))]]);
});

test("월말까지의 시세가 없거나 중간에 빠진 달이 있으면 순위를 정하지 않는다", () => {
  const parsed = parseChart(chart([["2026-11-30", 1000], ["2026-12-14", 940]]));
  assert.throws(() => monthlyGrowths(parsed, "2026-12"), /월말 시세/);
  assert.throws(() => monthlyGrowths(parsed, "2027-01"), /월말 시세/);
  assert.throws(() => parseChart({ chart: { result: null } }), /읽지 못했습니다/);

  const codes = Object.values(REFERENCES).flat();
  const withMonths = (...months) => new Map(codes.map((code) => [code, new Map(months.map((month) => [month, dec("1.1")]))]));
  assert.throws(() => combineGrowths(withMonths("2026-10", "2026-12")), /빠진 달/);
  assert.deepEqual(combineGrowths(withMonths("2026-11", "2026-12")).growths.stock.map(Number), [1.1, 1.1]);
});
