// كل الليرة بالنظام بالليرة الجديدة (1 جديدة = 100 قديمة): الأسعار المحفوظة، الشرائح، وسعر الدولار
// نسخ التطبيق 1.2.0 وأقدم بتبعت سعر الدولار بالقديمة (مثلاً 15900)، وحدود الشرائح معو بالقديمة كمان

// سعر دولار من هالرقم وفوق ← أكيد بالقديمة (السعر بالجديدة حوالي 160)
export const OLD_RATE_FROM = 1000;

export const isOldRate = (rate) => Number(rate) >= OLD_RATE_FROM;

// سعر الدولار ← دايماً بالجديدة. null / undefined بيضلوا متل ما هنن
export const toNewRate = (rate) => (isOldRate(rate) ? Number(rate) / 100 : rate);

// حدود شرائح انبعتت مع سعر دولار قديم ← بالجديدة (النسب ما بتتغيّر)
export const toNewTiers = (tiers) =>
  tiers.map((t) => ({ ...t, upTo: t.upTo === null ? null : t.upTo / 100 }));
