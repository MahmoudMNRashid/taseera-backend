import { test } from "node:test";
import assert from "node:assert/strict";
import { isOldRate, toNewRate, toNewTiers } from "../lira.js";
import { parseTiers, tierPrice } from "../marginTiers.js";

test("سعر الدولار القديم بيتحوّل، والجديد بيضل", () => {
  assert.equal(toNewRate(15950), 159.5);
  assert.equal(toNewRate("15900"), 159);
  assert.equal(toNewRate(159.5), 159.5);
  assert.equal(toNewRate(null), null);
  assert.equal(toNewRate(undefined), undefined);
  assert.equal(isOldRate("15900"), true);
  assert.equal(isOldRate(undefined), false);
});

test("تطبيق قديم وجديد بيطلعوا نفس سعر المبيع بالشرائح", () => {
  const old = toNewTiers(parseTiers("1000:100,2000:75,*:8").tiers);
  const now = parseTiers("10:100,20:75,*:8").tiers;
  assert.deepEqual(old, now);
  assert.equal(tierPrice(8.33, old), tierPrice(8.33, now));
});
