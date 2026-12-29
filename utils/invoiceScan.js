// قراءة صورة فاتورة بنموذج Gemini ورجّع السطور كـ JSON مرتب
// هون منستخرج القيم متل ما هي مكتوبة بالفاتورة (خام)، والتحويل لحقول المنتج بيصير بخطوة بعدين
import { GoogleGenAI } from "@google/genai";
import { httpError } from "./httpError.js";
import {
  OPENROUTER_URL,
  DEFAULT_GEMINI_MODEL,
  buildChain,
  nextStep,
  attemptTimeout,
  namesHint,
  needsStrongRead,
  strongSteps,
  buildOpenRouterBody,
  parseOpenRouterResponse,
  parseModelJson,
} from "./invoiceChain.js";

// دالة مو ثابت: بالـ index.js الـ imports بتتنفذ قبل dotenv.config()
// 3.6-flash هو اللي نجح بالتجربة (3.8 و 4-hydrogen كانوا مضغوطين 503 عالخطة المجانية)
export const defaultModel = () => process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;

// الـ client بينعمل أول مرة بس (lazy) لأنو dotenv لازم يكون اشتغل قبل
let client = null;
const getClient = () => {
  if (!process.env.GEMINI_API_KEY) {
    throw httpError(503, "قراءة الفواتير غير مفعّلة على الخادم (GEMINI_API_KEY غير موجود)");
  }
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return client;
};

// شكل الجواب المطلوب من النموذج (JSON Schema)
const num = { anyOf: [{ type: "number" }, { type: "null" }] };
const str = { anyOf: [{ type: "string" }, { type: "null" }] };

export const INVOICE_SCHEMA = {
  type: "object",
  properties: {
    supplier: { ...str, description: "Supplier / company name at the top of the invoice" },
    date: { ...str, description: "Invoice date as written" },
    currency: {
      type: "string",
      enum: ["USD", "SYP", "UNKNOWN"],
      description: "Currency of the prices on this invoice",
    },
    handwritten: { type: "boolean", description: "true if the product lines are handwritten (even on a printed form)" },
    invoiceTotal: { ...num, description: "Sum of the product lines as written on the invoice (before discounts/balances)" },
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description: "Clean product name: brand/type + weight or volume, WITHOUT the pack-count notation (e.g. شوكولا سنيكرز 50غ)",
          },
          quantity: num,
          unit: { ...str, description: "Unit word as written: علبة، طرد، قطعة، كيس، تنكة، كرتونة..." },
          packagePrice: { ...num, description: "Price of ONE invoice unit (one علبة/طرد/قطعة...) as written" },
          total: { ...num, description: "Line total as written" },
          unitsPerPackage: {
            ...num,
            description: "How many single pieces are inside ONE invoice unit, taken from the pack notation; 1 if the unit is قطعة; null if unknown",
          },
          confidence: { type: "string", enum: ["high", "medium", "low"], description: "How sure you are about the NAME" },
        },
        required: ["name", "quantity", "unit", "packagePrice", "total", "unitsPerPackage", "confidence"],
      },
    },
  },
  required: ["supplier", "date", "currency", "handwritten", "invoiceTotal", "lines"],
};

const PROMPT = `You are reading a photo of a wholesale invoice from a supplier to a small grocery shop in Syria.
Invoices may be printed, thermal receipts, or handwritten, in Arabic (Levantine), possibly with Eastern Arabic digits (٠١٢٣٤٥٦٧٨٩).

Extract every PRODUCT line. Rules:
- Ignore non-product rows: totals, discounts (الحسم), payments (الدفعة), customer balance (رصيد), item counts, footers, and handwritten side notes (e.g. "دفعت ٣ ملايين", "ترجيع ...").
- A number with no description next to it (a running subtotal between lines, a discount like "- 10", the final total, a crossed-out number) is never a product line.
- Ignore extra columns such as المستهلك, tax or gift (هدية) columns.
- Convert all numbers to Western digits. Remove thousands separators (1,440 -> 1440).

Name:
- Read the brand and product words exactly as written (Arabic). Do not translate or "fix" brand names.
- Keep the weight/volume of a single piece (50غ، 1.5 لتر، 1كغ).
- REMOVE the pack-count notation and its separators from the name; it goes into unitsPerPackage instead.
  "شوكولا كيندر 4 اصابع *20" -> name "شوكولا كيندر 4 اصابع", unitsPerPackage 20
  "شوكولا سنيكرز 50غ *24" -> name "شوكولا سنيكرز 50غ", unitsPerPackage 24
  "بسكويت ماريو شوكولا /6*24*30غ/" -> name "بسكويت ماريو شوكولا 30غ", unitsPerPackage 24
  Note: "4 اصابع" is part of the product (4 fingers), not a pack count.

unitsPerPackage:
- Pack notation is usually CARTON*PIECES*WEIGHT: in "6*24*30غ" sold per علبة, the علبة has 24 pieces (6 is boxes per carton). In "50غ*24" or "*24" the unit has 24 pieces.
- If the unit is قطعة, unitsPerPackage is 1 and packagePrice is the price of that one piece.
- Use null when unsure.

Currency (prices are often written without any currency sign):
- "USD" ONLY if the invoice explicitly shows dollars: $, دولار, or "العملة: $".
- "SYP" if it shows ل.س, ليرة, or there is no dollar sign and the amounts look like Syrian pounds.
- Shops often price in dollars without a sign and write the same total converted to pounds underneath. If the line amounts are small (e.g. 82, 19, 17.4) and another written total is roughly 100-200 or 10,000-20,000 times their total, the lines are "USD".
- Otherwise "UNKNOWN". Do not guess; the user will choose.
- Always copy the numbers exactly as written. Never convert or rescale amounts between currencies.

Handwriting:
- If a handwritten line is partly illegible, give your best reading of the name and set confidence to "low". Never invent lines that are not there.
- Handwritten invoices often have only a description, a quantity and a line total; leave packagePrice null if it is not written.
- Set handwritten to true when the product lines are written by hand, even if the form itself is printed.
- The quantity may be written inside the description instead of the quantity column, usually after ع or عدد ("سكر ع ٣" -> name "سكر", quantity 3). "ع×٤" or "×٤" also means 4 packages were bought: "نورا ٧٠٠ ع×٤ ... ٥٦" -> name "نورا 700", quantity 4, total 56. It is NOT the number of pieces inside a package, so unitsPerPackage stays null.
- A number that belongs to the product (700, 800, 50غ) stays in the name; it is not a quantity or a price.
- An amount added or subtracted under the subtotal without a product name is an old balance or a discount, not a product. invoiceTotal is the subtotal of the product lines, before it.
- 2 and 3 in Syrian handwriting: 2 is usually a plain curve with no tooth, like the letter "c" or "ح" without a dot, while 3 is often written with a single tooth, looking like a printed ٢. First find how THIS writer writes them: if both the "c" shape and the "٢" shape appear anywhere on the page, the "c" shape is 2 and the "٢" shape is 3, in quantities as well as prices. Use subtotals to confirm (٨٢ + ١٩ = "١٠c" means 83 + 19 = 102).
- Other digits: ٠ is a small dot and ٥ is a closed circle; ٧ opens upward and ٨ opens downward; ٤ and ٦ are not the same.
- A comma or dot followed by one or two digits is a decimal separator (٢٤,٥ = 24.5). Followed by three digits it separates thousands.
- After reading, check the arithmetic on the page: line totals against every written subtotal and total. If they differ, look again at the 2/3 and other unclear digits, but never change a clear digit to force a match.`;

// الـ JSON المطلوب بصيغة مثال (النماذج المجانية ما كلها بتدعم response_format)
const JSON_HINT = `
Reply with ONLY one JSON object, no markdown, no commentary, exactly this shape:
{"supplier": string|null, "date": string|null, "currency": "USD"|"SYP"|"UNKNOWN", "handwritten": boolean, "invoiceTotal": number|null,
 "lines": [{"name": string, "quantity": number|null, "unit": string|null, "packagePrice": number|null, "total": number|null, "unitsPerPackage": number|null, "confidence": "high"|"medium"|"low"}]}`;

const promptFor = (names) => PROMPT + namesHint(names);

// ── محاولة وحدة على مزوّد ونموذج معيّن ──────────────────────────────────────
const scanGemini = async ({ buffer, mimeType, model, timeoutMs, names }) => {
  const ai = getClient();
  const response = await ai.models.generateContent({
    model,
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType, data: buffer.toString("base64") } },
          { text: promptFor(names) },
        ],
      },
    ],
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: INVOICE_SCHEMA,
      // الـ SDK كان يعيد لحاله دقايق لما يكون في ضغط ← منلغي إعادته ومنعمل إعادة نحنا بنموذج تاني
      httpOptions: { retryOptions: { attempts: 1 } },
      ...(timeoutMs ? { abortSignal: AbortSignal.timeout(timeoutMs) } : {}),
    },
  });
  const result = parseModelJson(response.text);
  return { result, usage: response.usageMetadata ?? null, servedBy: model };
};

const scanOpenRouter = async ({ buffer, mimeType, model, timeoutMs, names }) => {
  const res = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
      "X-Title": "Taseera",
    },
    body: JSON.stringify(
      buildOpenRouterBody({ model, prompt: promptFor(names) + JSON_HINT, mimeType, base64: buffer.toString("base64") })
    ),
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw Object.assign(new Error(json?.error?.message ?? `openrouter ${res.status}`), { status: res.status });
  }
  const { text, usage, servedBy } = parseOpenRouterResponse(json);
  return { result: parseModelJson(text), usage, servedBy: servedBy ?? model };
};

// provider: "gemini" (افتراضي) | "openrouter". للتجارب (dev-tools) وللسلسلة
// names: أسماء منتجات المحل، بتساعد بخط اليد (invoiceChain.js namesHint)
export const scanInvoice = async ({ buffer, mimeType, model, provider = "gemini", timeoutMs = 0, names = [] }) => {
  const run = provider === "openrouter" ? scanOpenRouter : scanGemini;
  const used = model ?? (provider === "gemini" ? defaultModel() : undefined);
  const { result, usage, servedBy } = await run({ buffer, mimeType, model: used, timeoutMs, names });
  return { result, usage, model: servedBy, provider };
};

// القراءة التانية بالنموذج الأقوى. فشلت أو ما في وقت ← منرجع للقراءة الأولى، ما منضيّعها
const strongRead = async ({ first, buffer, mimeType, started, deadlineMs, names }) => {
  for (const step of strongSteps(process.env, first.model, { hasNames: names.length > 0 })) {
    const timeoutMs = attemptTimeout({ provider: step.provider, left: deadlineMs - (Date.now() - started) });
    if (!timeoutMs) break;
    try {
      const out = await scanInvoice({ buffer, mimeType, model: step.model, provider: step.provider, timeoutMs, names });
      if (!out.result.lines.length) continue;
      console.log(`invoice scan: handwriting reread by ${step.provider}/${out.model} in ${Date.now() - started}ms`);
      return { ...out, model: `${step.provider}/${out.model}` };
    } catch (err) {
      console.warn(`invoice scan: handwriting reread ${step.provider}/${step.model} failed (${err.status ?? err.code ?? err.name})`);
    }
  }
  return first;
};

// ── السلسلة: OpenRouter (4 نماذج مجانية) ثم Gemini ─────────────────────────
// deadlineMs: الوقت الكلي المسموح (Vercel بيقطع الطلب بعد 100 ثانية: Settings → Functions)
// names: أسماء منتجات المحل، للقراءة التانية بس
export const scanInvoiceWithFallback = async ({ buffer, mimeType, names = [], deadlineMs = Number(process.env.SCAN_DEADLINE_MS) || 92_000 }) => {
  const started = Date.now();
  const chain = buildChain(process.env);
  const skipped = new Set(); // مزوّدين مفتاحهم ما اشتغل
  let lastError = null;
  let sawQuota = false;

  for (const [i, step] of chain.entries()) {
    if (skipped.has(step.provider)) continue;
    const left = deadlineMs - (Date.now() - started);
    // نحجز وقت لـ Gemini آخر السلسلة (إذا لسا ما وصلنا إلو)
    const reserve = step.provider !== "gemini" && chain.some((s, j) => j > i && s.provider === "gemini") ? 20_000 : 0;
    const timeoutMs = attemptTimeout({ provider: step.provider, left, reserve });
    if (!timeoutMs) continue; // ما في وقت لهالمحاولة، يمكن بتبقى وحدة أرخص (Gemini)

    try {
      const out = await scanInvoice({ buffer, mimeType, model: step.model, provider: step.provider, timeoutMs });
      console.log(`invoice scan: ${step.provider}/${out.model} answered in ${Date.now() - started}ms (attempt ${i + 1}/${chain.length})`);
      const first = { ...out, model: `${step.provider}/${out.model}` };
      return needsStrongRead(out.result) ? await strongRead({ first, buffer, mimeType, started, deadlineMs, names }) : first;
    } catch (err) {
      if (err.statusCode) throw err; // httpError من عنا (مثلاً ما في ولا مفتاح)
      const action = nextStep(step.provider, err);
      console.warn(`invoice scan: ${step.provider}/${step.model} failed (${err.status ?? err.code ?? err.name}) → ${action}`);
      if (err.status === 429) sawQuota = true;
      lastError = err;
      if (action === "abort") throw httpError(502, "تعذّرت قراءة الفاتورة، جرّب صورة أخرى");
      if (action === "skipProvider") skipped.add(step.provider);
    }
  }

  if (!chain.some((s) => !skipped.has(s.provider)) && lastError) {
    throw httpError(503, "قراءة الفواتير غير مفعّلة على الخادم، راسلنا");
  }
  if (sawQuota && lastError?.status === 429) throw httpError(429, "انتهت حصة قراءة الفواتير لهذا اليوم، حاول غداً");
  throw httpError(503, "خدمة قراءة الفواتير مزدحمة الآن، حاول بعد قليل");
};
