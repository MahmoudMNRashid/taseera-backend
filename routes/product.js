import express from "express";
import { body, param, query } from "express-validator";
import {
  getProducts,
  getProductNames,
  createProduct,
  updateProduct,
  deleteProduct,
  restoreProduct,
  getPriceHistory,
  setCategoryBulk,
} from "../controllers/product.js";
import { checkSubscription } from "../middleware/checkSubscription.js";
import { validate } from "../middleware/validate.js";

const router = express.Router();
router.use(checkSubscription);

// كل validator دالة مشان نقدر نعمله optional بالتعديل بدون ما نأثر على الإضافة
const v = {
  productName: () => body("productName").isString().trim().notEmpty().withMessage("اسم المنتج مطلوب"),
  wholesalePackagePrice: () => body("wholesalePackagePrice").isFloat({ min: 0 }).toFloat()
    .withMessage("يجب أن يكون سعر الطرد رقماً موجباً"),
  unitsPerPackage: () => body("unitsPerPackage").isFloat({ gt: 0 }).toFloat()
    .withMessage("يجب أن يكون عدد الحبات أكبر من صفر"),
  currency: () => body("currency").isIn(["USD", "SYP"]).withMessage('يجب أن تكون العملة "USD" أو "SYP"'),
  categoryId: () => body("categoryId").optional({ values: "null" }).isMongoId()
    .withMessage("معرّف الفئة غير صالح"),
  // null ← بيمسح سعر المبيع
  retailPrice: () => body("retailPrice").optional({ values: "null" }).isFloat({ min: 0 }).toFloat()
    .withMessage("يجب أن يكون سعر المبيع رقماً موجباً"),
  // سعر الدولار وقت الحفظ، بينحفظ بسجل السعر بس
  rate: () => body("rate").optional({ values: "null" }).isFloat({ gt: 0 }).toFloat()
    .withMessage("يجب أن يكون سعر الدولار رقماً أكبر من صفر"),
};

const BULK_MAX = 2000;

const idParam = () => param("productId").isMongoId().withMessage("معرّف المنتج غير صالح");

const listValidators = [
  query("categoryId").optional()
    .custom((val) => val === "none" || /^[a-f\d]{24}$/i.test(val))
    .withMessage("معرّف الفئة غير صالح"),
];

const createValidators = [
  v.productName(), v.wholesalePackagePrice(), v.unitsPerPackage(), v.currency(), v.categoryId(), v.retailPrice(), v.rate(),
];

const updateValidators = [
  idParam(),
  v.productName().optional(),
  v.wholesalePackagePrice().optional(),
  v.unitsPerPackage().optional(),
  v.currency().optional(),
  v.categoryId(),
  v.retailPrice(),
  v.rate(),
  // true ← بيجدّد تاريخ السعر بلا تغيير (تأكيد إنو السعر لسا صح)
  body("confirmPrice").optional().isBoolean().withMessage("يجب أن يكون confirmPrice إما true أو false").toBoolean(),
];

// ربط فئة بمنتجات كتير بطلب واحد (أداة dev-tools/categories.html)
// { productIds: [...], categoryId: <id> | null }
const bulkCategoryValidators = [
  body("productIds").isArray({ min: 1, max: BULK_MAX }).withMessage(`يجب إرسال ما بين 1 و ${BULK_MAX} منتج`),
  body("productIds.*").isMongoId().withMessage("معرّف منتج غير صالح"),
  // لازم ينبعت صريح: غيابه ما بيعني null (وإلا طلب ناقص بيفك فئة الكل)
  body("categoryId").custom((val) => val === null || (typeof val === "string" && /^[a-f\d]{24}$/i.test(val)))
    .withMessage("يجب أن يكون categoryId معرّف فئة أو null"),
];

router.get("/", listValidators, validate, getProducts);
router.get("/names", getProductNames);
router.post("/bulk-category", bulkCategoryValidators, validate, setCategoryBulk);
router.post("/", createValidators, validate, createProduct);
router.patch("/:productId", updateValidators, validate, updateProduct);
router.delete("/:productId", [idParam()], validate, deleteProduct);
router.post("/:productId/restore", [idParam()], validate, restoreProduct);
router.get("/:productId/history", [idParam()], validate, getPriceHistory);

export default router;
