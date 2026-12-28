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
