import mongoose from "mongoose";
const Schema = mongoose.Schema;

// سلة صغيرة للتراجع عن حذف منتج: نسخة عن المنتج وسجل أسعاره، وبتنمسح لحالها بعد يوم
// الـ _id نفس _id المنتج، مشان يرجع هو نفسه (ذاكرة أسماء الفواتير بتضل مربوطة فيه)
const deletedProductSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "UserV2", required: true },
  product: { type: Schema.Types.Mixed, required: true },
  history: { type: [Schema.Types.Mixed], default: [] },
  deletedAt: { type: Date, default: Date.now, expires: 24 * 60 * 60 },
});

export default mongoose.model("DeletedProductV2", deletedProductSchema);
