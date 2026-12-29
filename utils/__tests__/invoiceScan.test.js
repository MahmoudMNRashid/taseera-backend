import { test } from "node:test";
import assert from "node:assert/strict";
import { scanInvoiceWithFallback } from "../invoiceScan.js";

// OpenRouter وهمي: بيسجّل كل طلب (النموذج، وإذا فيه أسماء المنتجات) وبيرد بالجواب المطلوب
const STRONG = "google/gemini-3.6-flash";
async function scan({ handwritten, names, failSecond }) {
  const calls = [];
  const saved = { fetch: globalThis.fetch, env: { ...process.env } };
  for (const k of ["GEMINI_API_KEY", "INVOICE_STRONG_MODEL", "SCAN_DEADLINE_MS"]) delete process.env[k];
  Object.assign(process.env, { OPENROUTER_API_KEY: "test", OPENROUTER_MODELS: STRONG });
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ model: body.model, named: init.body.includes("جلواز احمر") });
    if (failSecond && calls.length > 1) return new Response(JSON.stringify({ error: { code: 503, message: "busy" } }), { status: 503 });
    const invoice = { handwritten, currency: "USD", lines: [{ name: `قراءة ${calls.length}`, quantity: 1, total: 5, confidence: "high" }] };
    return new Response(JSON.stringify({ model: body.model, choices: [{ message: { content: JSON.stringify(invoice) } }] }), { status: 200 });
  };
  try {
    const out = await scanInvoiceWithFallback({ buffer: Buffer.from("x"), mimeType: "image/jpeg", names });
    return { calls, line: out.result.lines[0].name };
  } finally {
    globalThis.fetch = saved.fetch;
    process.env = saved.env;
  }
}

test("خط يد والنموذج الأقوى هو اللي قرا أول مرة ← منعيد القراءة مع أسماء المنتجات", async () => {
  const { calls, line } = await scan({ handwritten: true, names: ["جلواز احمر"] });
  assert.deepEqual(calls, [{ model: STRONG, named: false }, { model: STRONG, named: true }]);
  assert.equal(line, "قراءة 2");
});

test("مطبوعة أو محل بلا منتجات ← قراءة وحدة", async () => {
  assert.equal((await scan({ handwritten: false, names: ["جلواز احمر"] })).calls.length, 1);
  assert.equal((await scan({ handwritten: true, names: [] })).calls.length, 1);
});

test("القراءة التانية فشلت ← بترجع الأولى", async () => {
  const { calls, line } = await scan({ handwritten: true, names: ["جلواز احمر"], failSecond: true });
  assert.equal(calls.length, 2);
  assert.equal(line, "قراءة 1");
});
