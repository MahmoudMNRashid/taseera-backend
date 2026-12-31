import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseTiers, tierPrice, roundToStep } from "../marginTiers.js";

const DEFAULT = "10:100,20:75,40:50,70:35,120:20,250:12.5,1000:10,*:8";
const { tiers } = parseTiers(DEFAULT);
const price = (n) => tierPrice(n, tiers);

describe("tierPrice: أمثلة صاحب المحل", () => {
  for (const [wholesale, retail] of [
    [3, 5],
    [5, 10],
    [6, 10],
    [7, 15],
    [12, 20],
    [13, 25],
    [16, 30],
    [30, 45],
    [50, 70],
    [72, 95],
    [80, 95],
    [90, 110],
    [175, 195],
    [200, 225],
    [500, 550],
  ]) {
    it(`${wholesale} ← ${retail}`, () => assert.equal(price(wholesale), retail));
  }

  it("الحد الأعلى شامل: 10 بالضبط بالشريحة الأولى", () => assert.equal(price(10), 20));
  it("فوق آخر حد بنسبة وفوق", () => assert.equal(price(2000), 2160));
});

describe("tierPrice: الحارس", () => {
  it("10.01 ما بيقل عن أغلى سعر بالشريحة اللي تحتو (20)", () => assert.equal(price(10.01), 20));
  it("20.01 ← ما بيقل عن 35", () => assert.equal(price(20.01), 35));
  it("منتج أغلى ما بيطلع أرخص أبداً", () => {
    let prev = 0;
    for (let n = 1; n <= 1500; n += 0.37) {
      const p = price(n);
      assert.ok(p >= prev, `${n} ← ${p} < ${prev}`);
      prev = p;
    }
  });
  it("السعر مضاعف 5 ومش أقل من الجملة", () => {
    for (const n of [0.01, 3.33, 9.99, 123.45, 999.99]) {
      assert.equal(price(n) % 5, 0);
      assert.ok(price(n) >= n);
    }
  });
});

describe("roundToStep", () => {
  it("لأقرب 5، والنص لفوق", () => {
    for (const [n, want] of [[20, 20], [21, 20], [22.49, 20], [22.5, 25], [23, 25], [25, 25], [27, 25], [28, 30]]) {
      assert.equal(roundToStep(n, 0), want);
    }
  });
  it("أقل سعر 5: الرخيص ما بيصير 0", () => {
    assert.equal(roundToStep(0.01, 0.01), 5);
    assert.equal(price(0.67), 5);
    assert.equal(price(1), 5);
  });
  it("ما بينزل تحت التكلفة", () => {
    assert.equal(roundToStep(47, 47), 50);
    assert.equal(roundToStep(45, 45), 45);
    const zero = parseTiers("*:0").tiers;
    for (let i = 1; i <= 30000; i++) assert.ok(tierPrice(i / 100, zero) >= i / 100, String(i / 100));
  });
});

describe("parseTiers", () => {
  it("بيرتّب الحدود", () => {
    const r = parseTiers("2000:75,1000:100,*:8");
    assert.deepEqual(r.tiers.map((t) => t.upTo), [1000, 2000, null]);
  });
  it("بيقبل صف وفوق لحاله", () => assert.equal(parseTiers("*:10").tiers.length, 1));
  it("نسبة صفر مقبولة", () => assert.ok(parseTiers("1000:0,*:0").tiers));
  for (const bad of [
    "",
    undefined,
    "1000:100",
    "abc",
    "1000:100,*",
    "1000:100,1000:50,*:8",
    "0:100,*:8",
    "-5:100,*:8",
    "1000:501,*:8",
    "1000:-1,*:8",
    "1000:100,*:8,*:9",
    "1000:100,,*:8",
    "1e3:100,*:8",
    Array.from({ length: 10 }, (_, i) => `${(i + 1) * 1000}:10`).join(",") + ",*:8",
  ]) {
    it(`بيرفض ${JSON.stringify(bad)}`, () => assert.ok(parseTiers(bad).error));
  }
});
