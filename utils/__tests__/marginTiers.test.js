import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseTiers, tierPrice, ceilToStep } from "../marginTiers.js";

const DEFAULT = "10:100,20:75,40:50,70:35,120:20,250:12.5,1000:10,*:8";
const { tiers } = parseTiers(DEFAULT);
const price = (n) => tierPrice(n, tiers);

describe("tierPrice: أمثلة صاحب المحل", () => {
  for (const [wholesale, retail] of [
    [5, 10],
    [7, 15],
    [30, 45],
    [50, 70],
    [80, 100],
    [175, 200],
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

describe("ceilToStep", () => {
  it("بيقرّب لفوق", () => {
    assert.equal(ceilToStep(0.01), 5);
    assert.equal(ceilToStep(5), 5);
    assert.equal(ceilToStep(5.01), 10);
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
