// 校验 data/days/<date>.json 的结构与字段完整性
// 用法：node scripts/validate.mjs [YYYY-MM-DD] [--min 10]
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const args = process.argv.slice(2);
let date = "";
let min = 10;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--min") min = parseInt(args[++i], 10);
  else if (!args[i].startsWith("--")) date = args[i];
}
if (!date) {
  const d = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  date = d;
}
const errs = [];
const file = path.join(ROOT, "data", "days", date + ".json");
if (!fs.existsSync(file)) {
  console.error("FAIL 找不到文件: " + file);
  process.exit(1);
}
let day;
try {
  day = JSON.parse(fs.readFileSync(file, "utf8"));
} catch (e) {
  console.error("FAIL JSON 解析: " + e.message);
  process.exit(1);
}

const needKeys = ["world", "china", "finance", "oil", "coke"];
const WD = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const expWd = WD[new Date(date + "T12:00:00+08:00").getDay()];

if (day.date !== date) errs.push(`date=${day.date} 与文件名 ${date} 不一致`);
if (day.weekday !== expWd) errs.push(`weekday=${day.weekday} 应为 ${expWd}`);
if (!day.stamp || !String(day.stamp).includes(date)) errs.push("stamp 缺失或未含日期");
if (!Array.isArray(day.leads) || day.leads.length !== 3) errs.push(`leads 数量=${day.leads ? day.leads.length : "无"}（应为 3）`);
else {
  day.leads.forEach((l, i) => {
    if (!l || !l.k || String(l.k).length < 12) errs.push(`leads[${i}].k 过短`);
    if (!/<b>/.test(String(l.k || ""))) errs.push(`leads[${i}].k 缺少 <b> 小标题`);
    if (String(l.k).length > 1500) errs.push(`leads[${i}].k 过长(${String(l.k).length})`);
  });
}
if (!Array.isArray(day.sections) || day.sections.length !== needKeys.length) {
  errs.push(`sections 数量=${day.sections ? day.sections.length : "无"}（应为 ${needKeys.length}）`);
} else {
  const gotKeys = day.sections.map((s) => s.key);
  if (gotKeys.join(",") !== needKeys.join(",")) errs.push("板块顺序/键不符: " + gotKeys.join(","));
  const urls = new Map();
  for (const s of day.sections) {
    if (!s.name || !s.color) errs.push(`板块 ${s.key} 缺 name/color`);
    if (!Array.isArray(s.items)) { errs.push(`板块 ${s.key} 无 items`); continue; }
    if (s.items.length !== 10) errs.push(`板块 ${s.key} 条数=${s.items.length}（应为 10）`);
    if (s.items.length < min) errs.push(`板块 ${s.key} 条数 ${s.items.length} < 下限 ${min}`);
    s.items.forEach((it, i) => {
      const tag = `${s.key}[${i}]`;
      if (!it || typeof it !== "object") { errs.push(tag + " 非对象"); return; }
      for (const f of ["t", "d", "u", "s"]) {
        if (!it[f] || typeof it[f] !== "string") errs.push(`${tag}.${f} 缺失`);
      }
      if (it.t && it.t.length > 200) errs.push(`${tag}.t 过长(${it.t.length})`);
      if (it.d && it.d.length > 500) errs.push(`${tag}.d 过长(${it.d.length})`);
      if (it.u && !/^https?:\/\//.test(it.u)) errs.push(`${tag}.u 非 http 链接`);
      if (it.u) {
        if (urls.has(it.u)) urls.get(it.u).push(tag);
        else urls.set(it.u, [tag]);
      }
    });
  }
}

// 索引包含该日期
try {
  const idx = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "index.json"), "utf8"));
  if (!idx.days.some((d) => d.date === date)) errs.push("data/index.json 中缺少该日期");
} catch (e) { errs.push("data/index.json 无法读取: " + e.message); }

if (errs.length) {
  console.error(`FAIL ${date} 共 ${errs.length} 处问题：`);
  errs.slice(0, 40).forEach((e) => console.error("  - " + e));
  process.exit(1);
}
const total = day.sections.reduce((n, s) => n + s.items.length, 0);
const allUrls = day.sections.flatMap((s) => s.items.map((i) => i.u));
const dupGroups = new Set();
// 跨板块复用同一条原文允许存在，仅提示数量
console.log(`PASS ${date} ${day.weekday} | ${day.sections.length} 板块 × ${total / day.sections.length} 条 = ${total} 条 | leads 3 | 独立链接 ${new Set(allUrls).size}/${allUrls.length}`);
