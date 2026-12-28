// تقريب أسعار الليرة (الجديدة) بقائمة الأسعار، بخطوة على قد السعر
// سعر المبيع (لفوق):   أقل من 10 ← لأقرب 0.5  ·  10 – 999 ← لأقرب 1  ·  1,000 وفوق ← لأقرب 10
// سعر الجملة (للأقرب): نفس الشي، بس أقل من 10 ← لأقرب 0.05 (كاسة بـ 0.67 ما بتصير 0.5)
export const sypStep = (n) => (n < 10 ? 0.5 : n < 1000 ? 1 : 10);
const wholesaleStep = (n) => (n < 10 ? 0.05 : sypStep(n));

// الكسور الصغيرة من الضرب (101.00000001) ما لازم تطلّع خطوة كاملة لفوق
const EPS = 1e-9;
const clean = (n) => Math.round(n * 100) / 100; // 0.05 × 13 = 0.6500000000000001

// لأقرب خطوة (سعر الجملة)
export const roundSyp = (n) => {
  const step = wholesaleStep(n);
  return clean(Math.round(n / step) * step);
};

// لفوق (سعر المبيع: ما منبيع تحت نسبة الربح)
export const ceilSyp = (n) => {
  const step = sypStep(n);
  return clean(Math.ceil(n / step - EPS) * step);
};
