import express from "express";
import { body } from "express-validator";
import { applyInvoice, scanInvoice } from "../controllers/invoice.js";
import { checkSubscription } from "../middleware/checkSubscription.js";
import { validate } from "../middleware/validate.js";

const router = express.Router();
router.use(checkSubscription);

const applyValidators = [
  // سعر الدولار وقت الحفظ، واحد لكل الفاتورة (لسجل السعر)
  body("rate").optional({ values: "null" }).isFloat({ gt: 0 }).toFloat().withMessage("يجب أن يكون سعر الدولار رقماً أكبر من صفر"),
  body("lines").isArray({ min: 1, max: 200 }).withMessage("يجب أن تحتوي الفاتورة على سطر واحد على الأقل"),
  body("lines.*.action").isIn(["create", "update"]).withMessage('يجب أن يكون الإجراء "create" أو "update"'),
  body("lines.*.productId").optional().isMongoId().withMessage("معرّف المنتج غير صالح"),
  body("lines.*.productName").optional().isString().trim().notEmpty().withMessage("اسم المنتج مطلوب"),
  body("lines.*.wholesalePackagePrice").isFloat({ min: 0 }).toFloat().withMessage("يجب أن يكون سعر الطرد رقماً موجباً"),
  body("lines.*.unitsPerPackage").isFloat({ gt: 0 }).toFloat().withMessage("يجب أن يكون عدد الحبات أكبر من صفر"),
  body("lines.*.currency").isIn(["USD", "SYP"]).withMessage('يجب أن تكون العملة "USD" أو "SYP"'),
  body("lines.*.categoryId").optional({ values: "null" }).isMongoId().withMessage("معرّف الفئة غير صالح"),
  body("lines.*.invoiceName").optional().isString().trim().isLength({ max: 200 }),
];

// الصورة بتوصل بحقل assets (multer معمول global بالـ index.js)
router.post("/scan", scanInvoice);
router.post("/apply", applyValidators, validate, applyInvoice);

export default router;
