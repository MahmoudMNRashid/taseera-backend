import PriceHistory from "../models/priceHistory.js";
import { toNewRate } from "./lira.js";

export const PRICE_FIELDS = ["wholesalePackagePrice", "unitsPerPackage", "currency"];
export const HISTORY_LIMIT = 50;

// نسخة من سعر المنتج (قبل أو بعد التعديل) ← سطر بالسجل
// rate: سعر الدولار وقتها، بالليرة الجديدة دايماً (التطبيق القديم بيبعته بالقديمة)، null إذا ما انبعت (ما منخمّنه)
export const priceEntry = (userId, product, source, rate = null) => ({
  userId,
  productId: product._id,
  wholesalePackagePrice: product.wholesalePackagePrice,
  unitsPerPackage: product.unitsPerPackage,
  wholesaleUnitPrice: product.wholesaleUnitPrice,
  currency: product.currency,
  rate: toNewRate(rate) ?? null,
  at: product.latestWholeprice ?? new Date(),
  source,
});

// السعر تغيّر؟ (نفس منطق updateProduct: بس الحقول اللي انبعتت)
export const priceChanged = (product, changes) =>
  PRICE_FIELDS.some((f) => changes[f] !== undefined && changes[f] !== product[f]);

// تغيّرت العملة لحالها ونفس الأرقام ← تصحيح غلطة إدخال (كتب 1500 دولار وهي ليرة)، مش سعر جديد
// فالتاريخ بيضل متل ما هو، وما بينزاد سطر بالسجل
export const isCurrencyFix = (product, changes) =>
  changes.currency !== undefined &&
  changes.currency !== product.currency &&
  !priceChanged(product, { ...changes, currency: undefined });

// التصحيح بيمشي على سطر السعر الحالي بالسجل كمان، وإلا السجل بيضل بالعملة الغلط والتطبيق بيعرض سطر زيادة
// before = المنتج قبل التصحيح. إذا آخر سطر مش متله (أو ما في سجل) ما منلمس شي
export const fixHistoryCurrency = async (userId, before, currency) => {
  const last = await PriceHistory.findOne({ userId, productId: before.productId }).sort({ at: -1, _id: -1 });
  if (!last || priceChanged(last, before)) return;
  last.currency = currency;
  await last.save();
};

// منتج جديد ← أول سطر
export const recordNewPrice = (userId, product, source, rate) =>
  PriceHistory.create(priceEntry(userId, product, source, rate));

// تعديل سعر. before = نسخة السعر قبل التعديل (priceEntry قبل ما نغيّر المنتج)
// إذا المنتج ما إلو سجل (من قبل الميزة) منحفظ القديم كمان، مشان يبيّن من وين لوين
export const recordPriceChange = async (userId, before, product, source, rate) => {
  const hasHistory = await PriceHistory.exists({ userId, productId: product._id });
  const docs = hasHistory ? [] : [before];
  docs.push(priceEntry(userId, product, source, rate));
  await PriceHistory.insertMany(docs);
};

// الغلط بالسجل ما لازم يفشّل حفظ المنتج نفسه (السعر انحفظ، السجل إضافة)
export const safely = async (fn) => {
  try {
    await fn();
  } catch (err) {
    console.error("price history:", err.message);
  }
};
