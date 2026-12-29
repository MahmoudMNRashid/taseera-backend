import mongoose from "mongoose";
import Product from "../models/product.js";
import Category from "../models/category.js";
import PriceHistory from "../models/priceHistory.js";
import DeletedProduct from "../models/deletedProduct.js";
import { httpError, isDuplicateKey } from "../utils/httpError.js";
import { buildSearch } from "../utils/search.js";
import { clearsRetailPrice } from "../utils/retailPrice.js";
import { confirmsPrice } from "../utils/priceConfirm.js";
import {
  HISTORY_LIMIT,
  fixHistoryCurrency,
  isCurrencyFix,
  priceChanged as didPriceChange,
  priceEntry,
  recordNewPrice,
  recordPriceChange,
  safely,
} from "../utils/priceHistory.js";

const DUPLICATE_MSG = "يوجد منتج بالاسم نفسه";

const assertCategoryOwned = async (categoryId, userId) => {
  if (!categoryId) return;
  const exists = await Category.exists({ _id: categoryId, userId });
  if (!exists) throw httpError(404, "الفئة غير موجودة");
};

const round = (n) => Math.round(n * 10000) / 10000;

// ── عرض المنتجات مع بحث وفلترة وصفحات ──────────────────────────────────────
// ?search=رز  &categoryId=<id> | none  &page=1  &limit=20
// categoryId لفئة أب ← بيجيب منتجاتها + منتجات كل الأبناء
export const getProducts = async (req, res, next) => {
  try {
    const { search, categoryId } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);

    // ObjectId صريح لأنو الـ aggregate (تحت) ما بيعمل cast متل find
    const filter = { userId: new mongoose.Types.ObjectId(req.userId) };

    const s = search ? buildSearch(search) : null;
    if (s) filter.$and = s.filter;

    if (categoryId === "none") {
      filter.categoryId = null;
    } else if (categoryId) {
      const category = await Category.findOne({ _id: categoryId, userId: req.userId }).lean();
      if (!category) throw httpError(404, "الفئة غير موجودة");

      if (!category.parent) {
        const children = await Category.find({ userId: req.userId, parent: category._id }).select("_id").lean(); // userId ← بيستعمل الـ index
        filter.categoryId = { $in: [category._id, ...children.map((c) => c._id)] };
      } else {
        filter.categoryId = category._id;
      }
    }

    let products, total;

    if (s) {
      // ترتيب حسب الصلة: كل الكلمات حرفياً بلا تسامح حروف المد (3) + بيبلّش بأول كلمة (2)
      // + الكلمات متتالية بنفس الترتيب (1)، بعدين أبجدي
      const [result] = await Product.aggregate([
        { $match: filter },
        {
          $addFields: {
            _score: {
              $add: [
                {
                  $cond: [
                    { $and: s.strict.map((regex) => ({ $regexMatch: { input: "$productName", regex, options: "i" } })) },
                    3,
                    0,
                  ],
                },
                { $cond: [{ $regexMatch: { input: "$productName", regex: s.prefix, options: "i" } }, 2, 0] },
                { $cond: [{ $regexMatch: { input: "$productName", regex: s.phrase, options: "i" } }, 1, 0] },
              ],
            },
          },
        },
        { $sort: { _score: -1, productName: 1 } },
        {
          $facet: {
            products: [
              { $skip: (page - 1) * limit },
              { $limit: limit },
              { $project: { userId: 0, __v: 0, _score: 0 } },
            ],
            total: [{ $count: "n" }],
          },
        },
      ]);
      products = result.products;
      total = result.total[0]?.n || 0;
    } else {
      [products, total] = await Promise.all([
        Product.find(filter)
          .sort({ productName: 1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .select("-userId -__v")
          .lean(),
        Product.countDocuments(filter),
      ]);
    }

    res.status(200).json({
      products,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    next(error);
  }
};

// ── أسماء المنتجات حسب الفئة (بلا أسعار) ───────────────────────────────────
// التطبيق بيقترح منها فئة للمنتج الجديد. اللي بلا فئة ما بتفيد فما بتنبعت
export const getProductNames = async (req, res, next) => {
  try {
    const groups = await Product.aggregate([
      { $match: { userId: new mongoose.Types.ObjectId(req.userId), categoryId: { $ne: null } } },
      { $group: { _id: "$categoryId", names: { $push: "$productName" } } },
      { $project: { _id: 0, categoryId: "$_id", names: 1 } },
    ]);
    res.status(200).json({ groups });
  } catch (error) {
    next(error);
  }
};

// ── إضافة منتج ─────────────────────────────────────────────────────────────
export const createProduct = async (req, res, next) => {
  const { productName, wholesalePackagePrice, unitsPerPackage, currency, categoryId = null, retailPrice = null, rate } = req.body;

  try {
    await assertCategoryOwned(categoryId, req.userId);

    const product = await Product.create({
      userId: req.userId,
      productName,
      wholesalePackagePrice,
      unitsPerPackage,
      wholesaleUnitPrice: round(wholesalePackagePrice / unitsPerPackage),
      currency,
      latestWholeprice: new Date(),
      categoryId: categoryId || null,
      retailPrice,
    });
    await safely(() => recordNewPrice(req.userId, product, "manual", rate));

    const { userId, __v, ...data } = product.toObject();
    res.status(201).json({ message: "تمت إضافة المنتج", product: data });
  } catch (error) {
    if (isDuplicateKey(error)) return next(httpError(409, DUPLICATE_MSG));
    next(error);
  }
};

// ── تعديل منتج (جزئي: بتبعت بس الحقول اللي بدك تغيّرها) ──────────────────
// categoryId: null ← بيصير بدون فئة. retailPrice: null ← بلا سعر مبيع
export const updateProduct = async (req, res, next) => {
  const { productId } = req.params;
  const fields = ["productName", "wholesalePackagePrice", "unitsPerPackage", "currency", "categoryId", "retailPrice"];

  try {
    const product = await Product.findOne({ _id: productId, userId: req.userId });
    if (!product) throw httpError(404, "المنتج غير موجود");

    if (req.body.categoryId !== undefined) {
      await assertCategoryOwned(req.body.categoryId, req.userId);
    }

    // قلب العملة بلا تغيير الأرقام = تصحيح غلطة، مش سعر جديد (utils/priceHistory.js)
    const currencyFix = isCurrencyFix(product, req.body);
    const priceChanged = !currencyFix && didPriceChange(product, req.body);
    // نسخة السعر القديم قبل ما نغيّر (للسجل)
    const before = priceChanged || currencyFix ? priceEntry(req.userId, product, null) : null;
    if (clearsRetailPrice(product, req.body)) product.retailPrice = null;

    for (const f of fields) {
      if (req.body[f] !== undefined) product[f] = f === "categoryId" ? req.body[f] || null : req.body[f];
    }

    if (priceChanged) {
      product.wholesaleUnitPrice = round(product.wholesalePackagePrice / product.unitsPerPackage);
      product.latestWholeprice = new Date();
    }

    // تأكيد السعر بلا تغيير: بس بنجدّد التاريخ، بلا سجل
    if (confirmsPrice(req.body, priceChanged)) product.latestWholeprice = new Date();

    await product.save();
    if (priceChanged) await safely(() => recordPriceChange(req.userId, before, product, "manual", req.body.rate));
    if (currencyFix) await safely(() => fixHistoryCurrency(req.userId, before, product.currency));

    const { userId, __v, ...data } = product.toObject();
    res.status(200).json({ message: "تم تعديل المنتج", product: data });
  } catch (error) {
    if (isDuplicateKey(error)) return next(httpError(409, DUPLICATE_MSG));
    next(error);
  }
};

// ── ربط فئة بمنتجات كتير (أو null ← بلا فئة) ─────────────────────────────
// السعر ما بيتغيّر، فلا latestWholeprice ولا سجل أسعار
export const setCategoryBulk = async (req, res, next) => {
  const { productIds, categoryId } = req.body;

  try {
    await assertCategoryOwned(categoryId, req.userId);
    const ids = [...new Set(productIds)];
    const { matchedCount, modifiedCount } = await Product.updateMany(
      { userId: req.userId, _id: { $in: ids } },
      { categoryId: categoryId || null }
    );

    res.status(200).json({
      message: "تم ربط الفئة",
      matched: matchedCount, // لقيناهن عند المستخدم
      modified: modifiedCount, // تغيّرت فئتهن فعلاً
      notFound: ids.length - matchedCount,
    });
  } catch (error) {
    next(error);
  }
};

// ── حذف منتج ───────────────────────────────────────────────────────────────
// قبل الحذف منحفظ نسخة عنه وعن سجله (models/deletedProduct.js) ← POST /products/:id/restore بيرجّعه
export const deleteProduct = async (req, res, next) => {
  try {
    const own = { _id: req.params.productId, userId: req.userId };
    const product = await Product.findOne(own).lean();
    if (!product) throw httpError(404, "المنتج غير موجود");

    const history = await PriceHistory.find({ userId: req.userId, productId: product._id }).lean();
    await DeletedProduct.replaceOne(
      { _id: product._id },
      { userId: req.userId, product, history, deletedAt: new Date() },
      { upsert: true }
    );
    await Product.deleteOne(own);
    await safely(() => PriceHistory.deleteMany({ userId: req.userId, productId: product._id }));

    res.status(200).json({ message: "تم حذف المنتج", productId: product._id });
  } catch (error) {
    next(error);
  }
};

// ── التراجع عن حذف منتج ────────────────────────────────────────────────────
// بيرجع بنفس الـ _id والتاريخ وسجل الأسعار. فئته انحذفت بهالوقت ← بيرجع بدون فئة
export const restoreProduct = async (req, res, next) => {
  const own = { _id: req.params.productId, userId: req.userId };
  try {
    let product = await Product.findOne(own); // كبس مرتين ← رجع من قبل
    if (!product) {
      const trash = await DeletedProduct.findOne(own).lean();
      if (!trash) throw httpError(404, "انتهت مدة التراجع عن الحذف");

      const { categoryId } = trash.product;
      const hasCategory = categoryId && (await Category.exists({ _id: categoryId, userId: req.userId }));
      product = await Product.create({ ...trash.product, categoryId: hasCategory ? categoryId : null });
      if (trash.history.length) await safely(() => PriceHistory.insertMany(trash.history));
      await safely(() => DeletedProduct.deleteOne(own));
    }

    const { userId, __v, ...data } = product.toObject();
    res.status(200).json({ message: "تم استرجاع المنتج", product: data });
  } catch (error) {
    if (isDuplicateKey(error)) return next(httpError(409, DUPLICATE_MSG));
    next(error);
  }
};

// ── سجل أسعار منتج (الأحدث أول) ───────────────────────────────────────────
// فاضي ← المنتج ما تغيّر سعره من وقت ما بلّش السجل (التطبيق بيعرض السعر الحالي بس)
export const getPriceHistory = async (req, res, next) => {
  try {
    const exists = await Product.exists({ _id: req.params.productId, userId: req.userId });
    if (!exists) throw httpError(404, "المنتج غير موجود");

    const history = await PriceHistory.find({ userId: req.userId, productId: req.params.productId })
      .sort({ at: -1, _id: -1 })
      .limit(HISTORY_LIMIT)
      .select("wholesalePackagePrice unitsPerPackage wholesaleUnitPrice currency rate at source")
      .lean();

    res.status(200).json({ history });
  } catch (error) {
    next(error);
  }
};
