// شرائح الربح لقائمة الزبائن (pure، بلا Mongo)
// الشكل المنقول بالرابط: "10:100,20:75,*:8" ← لحد 10 ربح 100%، لحد 20 ربح 75%… وفوق ذلك 8%
// الشريحة بتنختار بسعر الوحدة الخام بالليرة الجديدة، والحد الأعلى شامل (10 بالضبط ← الشريحة الأولى)

export const MAX_TIER_ROWS = 10; // مع صف «وفوق»
export const MAX_PERCENT = 500;
export const ROUND_STEP = 5; // ليرة جديدة

// ← { tiers: [{ upTo, percent }...] (مرتّبة، آخرها upTo: null) } أو { error }
export const parseTiers = (str) => {
  if (typeof str !== "string" || !str.trim()) return { error: "لا توجد شرائح" };
  const parts = str.split(",").map((s) => s.trim());
  if (parts.length > MAX_TIER_ROWS) return { error: `عدد الشرائح كبير، الحد الأقصى ${MAX_TIER_ROWS}` };

  const bounded = [];
  let rest = null;
  for (const part of parts) {
    const m = /^(\*|\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(part);
    if (!m) return { error: `شريحة غير صحيحة: "${part}"` };
    const percent = Number(m[2]);
    if (percent > MAX_PERCENT) return { error: `يجب أن تكون النسبة بين 0 و ${MAX_PERCENT}` };
    if (m[1] === "*") {
      if (rest) return { error: "يوجد أكثر من صف «وما فوق»" };
      rest = { upTo: null, percent };
      continue;
    }
    const upTo = Number(m[1]);
    if (!(upTo > 0)) return { error: "يجب أن يكون الحد أكبر من صفر" };
    bounded.push({ upTo, percent });
  }
  if (!rest) return { error: "يجب إضافة صف «وما فوق»" };

  bounded.sort((a, b) => a.upTo - b.upTo);
  for (let i = 1; i < bounded.length; i++) {
    if (bounded[i].upTo === bounded[i - 1].upTo) return { error: "يوجد حدّان متساويان" };
  }
  return { tiers: [...bounded, rest] };
};

// ← نص صالح كـ validator لـ express-validator (بيرمي عند الغلط)
export const tiersValidator = (value) => {
  const { error } = parseTiers(value);
  if (error) throw new Error(error);
  return true;
};

// تقريب سعر المبيع لأقرب 5، لتحت أو لفوق (21 ← 20 ، 23 ← 25)، والنص بالزبط لفوق (22.5 ← 25)
// حمايتين: أقل سعر 5 (مشان الرخيص ما يصير 0)، وما بينزل تحت التكلفة (47 بربح 0% ← 50 مش 45)
export const roundToStep = (price, cost) => {
  const near = Math.max(Math.round(price / ROUND_STEP + 1e-9) * ROUND_STEP, ROUND_STEP);
  return near < cost ? Math.ceil(price / ROUND_STEP - 1e-9) * ROUND_STEP : near;
};

// سعر المبيع لسعر وحدة خام (بالليرة الجديدة)
// الحارس: ما بيقل عن أغلى سعر بالشريحة اللي تحتو (9.9 بنسبة 100% = 19.8 ما بيصير أغلى من 10.01 بنسبة 75%)
export const tierPrice = (unitSyp, tiers) => {
  let top = 0; // أعلى سعر مبيع ممكن للشرائح اللي تحت
  for (const tier of tiers) {
    const isLast = tier.upTo === null;
    if (isLast || unitSyp <= tier.upTo) {
      return roundToStep(Math.max(unitSyp * (1 + tier.percent / 100), top), unitSyp);
    }
    top = Math.max(top, tier.upTo * (1 + tier.percent / 100));
  }
  return roundToStep(unitSyp, unitSyp); // ما بيوصل هون (آخر شريحة دايماً upTo: null)
};
