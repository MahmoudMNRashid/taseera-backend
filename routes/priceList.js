import express from "express";
import { query } from "express-validator";
import { getPriceList } from "../controllers/priceList.js";
import { checkSubscription } from "../middleware/checkSubscription.js";
import { tiersValidator } from "../utils/marginTiers.js";
import { validate } from "../middleware/validate.js";

const router = express.Router();
router.use(checkSubscription);

router.get(
  "/",
  [
    query("categoryId").isMongoId().withMessage("اختر فئة"),
    query("rate").optional().isFloat({ gt: 0 }).withMessage("يجب أن يكون سعر الدولار أكبر من صفر"),
    query("format").optional().isIn(["json", "html"]).withMessage('يجب أن يكون format "json" أو "html"'),
    query("type").optional().isIn(["wholesale", "retail"]).withMessage('يجب أن يكون type "wholesale" أو "retail"'),
    query("pricing").optional().isIn(["margin", "direct", "tiers"]).withMessage('يجب أن يكون pricing "margin" أو "direct" أو "tiers"'),
    query("tiers")
      .if(query("pricing").equals("tiers"))
      .custom(tiersValidator),
    query("useDirect").optional().isIn(["0", "1"]).withMessage("يجب أن يكون useDirect إما 0 أو 1"),
    query("margin").optional().isFloat({ min: 0, max: 500 }).withMessage("يجب أن تكون نسبة الربح بين 0 و 500"),
  ],
  validate,
  getPriceList
);

export default router;
