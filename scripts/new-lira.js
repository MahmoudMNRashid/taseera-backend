// تحويل أسعار المالك (OWNER_PHONE) من الليرة القديمة للجديدة، حسب مراجعة الكتالوج
//
//   node --env-file=.env scripts/new-lira.js --plan=<proposal.json> [--edits=<taseera-edits.json>]           ← تجربة بس
//   node --env-file=.env scripts/new-lira.js --plan=... [--edits=...] --apply                                ← كتابة
//
// - الأسعار مخلوطة (قسم صار بالجديدة)، فكل منتج إلو قراره بالمراجعة: old ÷ 100، new متل ما هو، ask ما بينلمس
// - المنتج بيتعدّل بس إذا سعره لسا متل وقت المراجعة. اللي تغيّر أو انضاف بعدها بينكتب بالتقرير
// - تاريخ آخر سعر ما بيتغيّر (القيمة نفسها)، وسجل الأسعار بيتحوّل سطر سطر مشان نسب التغيير تضل صح
// - ما بيكتب إذا في منتج مو محسوم (إلا مع --leave-undecided)، أو محل تاني عنده أسعار بالليرة
// - خود نسخة احتياطية جديدة قبل --apply
import fs from "fs";
import dns from "dns";
import { pathToFileURL } from "url";
import mongoose from "mongoose";

const { MongoClient, ObjectId } = mongoose.mongo;

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const APPLY = process.argv.includes("--apply");
const LEAVE = process.argv.includes("--leave-undecided"); // المو محسوم بيضل متل ما هو، وصاحبه بيصلّحه من التطبيق
const CUT = new Date("2026-09-02T00:00:00Z"); // قبل هالتاريخ كل الأسعار بالقديمة (من المراجعة)

const r4 = (n) => Math.round(n * 1e4) / 1e4;

// سطر سجل ← old | new | null (مو ليرة أو مو محسوم). scale = قرار المنتج، unit = سعر حبته بعد التحويل
export const historyScale = (h, product, scale, unit) => {
  const lira = h.currency === "SYP" || (h.wholesalePackagePrice >= 195 && h.wholesaleUnitPrice > 5); // ليرة مسجّلة دولار بالغلط
  if (!lira || scale === "ask" || !scale) return null;
  if (h.wholesalePackagePrice === product.wholesalePackagePrice && h.unitsPerPackage === product.unitsPerPackage) return scale;
  if (new Date(h.at) < CUT) return "old";
  const far = (v) => Math.abs(Math.log(v / unit));
  return far(h.wholesaleUnitPrice) <= far(h.wholesaleUnitPrice / 100) ? "new" : "old";
};

// الحقول الجديدة، أو null إذا ما في شي يتغيّر
export const convert = (d, scale) => {
  const set = {};
  if (scale === "old") {
    set.wholesalePackagePrice = r4(d.wholesalePackagePrice / 100);
    set.wholesaleUnitPrice = r4(set.wholesalePackagePrice / d.unitsPerPackage);
    if (d.retailPrice != null && d.currency === "SYP") set.retailPrice = r4(d.retailPrice / 100);
  }
  if ((scale === "old" || scale === "new") && d.currency === "USD") set.currency = "SYP";
  return Object.keys(set).length ? set : null;
};

async function connectDb() {
  dns.setServers(["8.8.8.8", "1.1.1.1"]); // متل utils/connect.js، بس بلا سيرفر وبلا mongoose
  const hosts = ["00", "01", "02"].map((n) => `ac-d8kj711-shard-00-${n}.qdwwmja.mongodb.net:27017`).join(",");
  const { MONGO_CONNECT_USER_NAME: u, MONGO_CONNECT_PASSWORD: p, MONGO_CONNECT_DB: name } = process.env;
  const client = new MongoClient(`mongodb://${u}:${p}@${hosts}/?tls=true&replicaSet=atlas-6juh67-shard-0&authSource=admin`);
  await client.connect();
  return { client, db: client.db(name) };
}

async function main() {
  if (!arg("plan")) throw new Error("ناقص --plan=<proposal.json>");
  const plan = JSON.parse(fs.readFileSync(arg("plan"), "utf8")).items;
  const edits = arg("edits") ? JSON.parse(fs.readFileSync(arg("edits"), "utf8")).edits : {};
  const byId = new Map(plan.map((x) => [x.id, { ...x, s: edits[x.id]?.s ?? x.s }]));

  const { client, db } = await connectDb();
  try {
    const owner = await db.collection("userv2").findOne({ phoneNumber: process.env.OWNER_PHONE }, { projection: { _id: 1 } });
    if (!owner) throw new Error("ما في حساب مالك");
    const userId = owner._id;
    const products = await db.collection("productv2").find({ userId }).toArray();
    const history = await db.collection("pricehistoryv2").find({ userId }).toArray();
    const others = await db.collection("productv2").countDocuments({ userId: { $ne: userId }, currency: "SYP" });

    const ops = { productv2: [], pricehistoryv2: [] };
    const undecided = [];
    const moved = [];
    const unreviewed = [];
    const decided = new Map();
    const counts = { old: 0, new: 0, currency: 0 };

    for (const p of products) {
      const x = byId.get(String(p._id));
      const same = x && x.pk === p.wholesalePackagePrice && x.u === p.unitsPerPackage && x.c === p.currency;
      if (!same) {
        if (p.currency === "SYP") (x ? moved : unreviewed).push(p);
        continue;
      }
      if (!x.s) continue; // دولار عادي
      if (x.s === "ask") {
        undecided.push(p);
        continue;
      }
      const set = convert(p, x.s);
      decided.set(String(p._id), { p, scale: x.s, unit: set?.wholesaleUnitPrice ?? p.wholesaleUnitPrice });
      counts[x.s]++;
      if (set?.currency) counts.currency++;
      if (set) ops.productv2.push({ doc: p, set });
    }

    const historyCounts = { old: 0, new: 0 };
    for (const h of history) {
      const d = decided.get(String(h.productId));
      if (!d) continue;
      const scale = historyScale(h, d.p, d.scale, d.unit);
      if (!scale) continue;
      historyCounts[scale]++;
      const set = convert(h, scale);
      if (set) ops.pricehistoryv2.push({ doc: h, set });
    }

    console.log(APPLY ? "── كتابة ──" : "── تجربة (ما في كتابة) ──");
    console.log(`منتجات المالك: ${products.length}`);
    console.log(`  رح تنقسم على 100: ${counts.old}  ·  بالجديدة أصلاً: ${counts.new}  ·  عملتها من دولار لليرة: ${counts.currency}`);
    console.log(`سجل الأسعار: ${history.length} سطر  ·  قديم ${historyCounts.old}  ·  جديد ${historyCounts.new}`);
    console.log(`رح ينكتب: ${ops.productv2.length} منتج و ${ops.pricehistoryv2.length} سطر سجل`);
    const show = (title, list) => {
      if (!list.length) return;
      console.log(`${title}: ${list.length}`);
      for (const p of list) console.log(`  - ${p.productName}  (${p.wholesalePackagePrice}/${p.unitsPerPackage} ${p.currency})`);
    };
    show("مو محسومة بالمراجعة", undecided);
    show("تغيّر سعرها بعد المراجعة", moved);
    show("ليرة ومو موجودة بالمراجعة", unreviewed);
    if (others) console.log(`محلات تانية عندها ${others} منتج بالليرة`);

    const blocked = (LEAVE ? 0 : undecided.length) + moved.length + unreviewed.length + others;
    if (blocked) console.log("لسا في شي مو محسوم ← ما بينكتب شي");
    if (!APPLY || blocked) return;

    for (const [col, list] of Object.entries(ops)) {
      if (!list.length) continue;
      // الشرط بالفلتر: إذا السعر تغيّر بهاللحظة السطر ما بينلمس
      const res = await db.collection(col).bulkWrite(
        list.map(({ doc, set }) => ({
          updateOne: {
            filter: {
              _id: new ObjectId(doc._id),
              userId,
              wholesalePackagePrice: doc.wholesalePackagePrice,
              unitsPerPackage: doc.unitsPerPackage,
              currency: doc.currency,
            },
            update: { $set: set },
          },
        })),
        { ordered: false }
      );
      console.log(`${col}: انكتب ${res.modifiedCount} من ${list.length}`);
      // تحقق: كل سطر صار متل المطلوب، وباقي حقوله ما تغيّرت
      const live = new Map((await db.collection(col).find({ userId }).toArray()).map((d) => [String(d._id), d]));
      const wrong = list.filter(({ doc, set }) => JSON.stringify(live.get(String(doc._id))) !== JSON.stringify({ ...doc, ...set }));
      console.log(wrong.length ? `  انتبه: ${wrong.length} سطر مو متل المطلوب` : "  التحقق تمام");
    }
  } finally {
    await client.close();
  }
}

// بس إذا انشغّل مباشرة (مو import من فحص)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error("غلط:", err.message);
    process.exitCode = 1;
  });
}
