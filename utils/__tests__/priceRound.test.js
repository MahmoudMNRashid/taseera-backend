import { test } from "node:test";
import assert from "node:assert/strict";
import { sypStep, roundSyp, ceilSyp } from "../priceRound.js";

test("خطوة سعر المبيع على قد السعر", () => {
  assert.equal(sypStep(5), 0.5);
  assert.equal(sypStep(10), 1);
  assert.equal(sypStep(999), 1);
  assert.equal(sypStep(1000), 10);
});

test("ceilSyp: أمثلة من منتجات حقيقية (ربح 12.5%)", () => {
  assert.equal(ceilSyp((200 / 24) * 1.125), 9.5); // 9.375
  assert.equal(ceilSyp((500 / 12) * 1.125), 47); // 46.875
  assert.equal(ceilSyp(188 * 1.125), 212); // 211.5
  assert.equal(ceilSyp(1055 * 1.125), 1190); // 1186.9
  assert.equal(ceilSyp(0.6666 * 1.125), 1);
});

test("ceilSyp: ما بيطلع لفوق بسبب كسور الضرب", () => {
  assert.equal(ceilSyp(100 * 1.05), 105); // 105.00000000000001
  assert.equal(ceilSyp(2000), 2000);
  assert.equal(ceilSyp(9.5), 9.5);
});

test("ceilSyp: ما بينزل تحت السعر أبداً", () => {
  for (const n of [0.12, 1.2, 9.51, 9.99, 101.25, 999.5, 1000.1, 3333.3]) assert.ok(ceilSyp(n) >= n, String(n));
});

test("roundSyp: سعر الجملة لأقرب خطوة، والرخيص بيضل قريب", () => {
  assert.equal(roundSyp(0.6666), 0.65);
  assert.equal(roundSyp(8.3333), 8.35);
  assert.equal(roundSyp(41.6667), 42);
  assert.equal(roundSyp(1211.75), 1210);
  assert.equal(roundSyp(0), 0);
});
