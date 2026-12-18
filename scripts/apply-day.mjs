// 把模型产出的精简计划 work/plan-<date>.json 落成正式数据文件：
//   - 自动补全 URL / 来源 / 颜色 / 板块名 / 日期 / 星期 / stamp
//   - 写入 data/days/<date>.json，更新 data/index.json（去重、倒序、90 天封顶）
//   - 调用 scripts/validate.mjs 校验，输出 PASS/FAIL
// 用法：node scripts/apply-day.mjs [YYYY-MM-DD] [--dry]
//   --dry 只检查 plan 是否可用，不写文件
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const args = process.argv.slice(2);
const dry = args.includes("--dry");
const argDate = args.find((a) => !a.startsWith("--"));

const bj = new Date(Date.now() + 8 * 3600e3);
const today = bj.toISOString().slice(0, 10);
const hhmm = String(bj.getUTCHours()).padStart(2, "0") + ":" + String(bj.getUTCMinutes()).padStart(2, "0");
const date = argDate || today;
const WD = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const weekday = WD[new Date(date + "T12:00:00+08:00").getDay()];

const SECTIONS = [
  { key: "world", name: "世界新闻", color: "#2f6fd0" },
  { key: "china", name: "中国新闻", color: "#c0392b" },
  { key: "finance", name: "财经新闻", color: "#a8761c" },
  { key: "oil", name: "石油行情", color: "#1f6f70" },
  { key: "coke", name: "石油焦行情", color: "#5f4a9e" },
];

const candFile = path.join(ROOT, "work", `candidates-${date}.json`);
const planFile = path.join(ROOT, "work", `plan-${date}.json`);
const errs = [];

function die(msg) {
  console.log("APPLY FAIL: " + msg);
  process.exit(1);
}
if (!fs.existsSync(candFile)) die(`找不到候选文件 ${path.relative(ROOT, candFile)}，请先运行 node scripts/collect.mjs`);
if (!fs.existsSync(planFile)) die(`找不到计划文件 ${path.relative(ROOT, planFile)}（先写精简计划再跑本脚本）`);

let cand, plan;
try { cand = JSON.parse(fs.readFileSync(candFile, "utf8")); } catch (e) { die("candidates 解析失败: " + e.message); }
try { plan = JSON.parse(fs.readFileSync(planFile, "utf8")); } catch (e) { die("plan 解析失败: " + e.message); }
if (cand.date && cand.date !== date) die(`候选文件 date=${cand.date} 与目标日期 ${date} 不一致（是否忘了先跑 collect.mjs）`);
if (plan.date && plan.date !== date) errs.push(`plan.date=${plan.date} 与目标日期 ${date} 不一致`);

// ---- stamp ----
let stamp = plan.stamp;
if (stamp == null || stamp === "") stamp = `数据截至 ${date} ${hhmm}（北京时间）｜ 数据窗口 过去24小时`;
if (typeof stamp !== "string") errs.push("stamp 应为字符串");
else {
  stamp = stamp.replace(/\s+/g, " ").trim();
  if (!stamp.includes(date)) errs.push(`stamp 未包含日期 ${date}`);
  if (stamp.length > 1200) errs.push(`stamp 过长(${stamp.length})`);
}

// ---- leads ----
const leads = [];
if (!Array.isArray(plan.leads) || plan.leads.length !== 3) {
  errs.push(`leads 必须恰好 3 条（当前 ${Array.isArray(plan.leads) ? plan.leads.length : "无"}）`);
} else {
  plan.leads.forEach((l, i) => {
    let k = typeof l === "string" ? l : l && (l.k || l.text);
    if (typeof k !== "string") { errs.push(`leads[${i}] 应为字符串或 {k}`); return; }
    k = k.replace(/\r?\n+/g, " ").trim();
    if (k.length < 40) errs.push(`leads[${i}] 正文过短(${k.length})`);
    if (k.length > 1500) errs.push(`leads[${i}] 过长(${k.length})`);
    if (!/<b>[\s\S]+<\/b>/.test(k)) errs.push(`leads[${i}] 缺 <b>小标题</b>`);
    leads.push({ k });
  });
}

// ---- picks -> sections ----
const usedUrls = new Map();
const outSections = [];
if (!plan.picks || typeof plan.picks !== "object") {
  errs.push("plan.picks 缺失（应含 world/china/finance/oil/coke 各 10 条）");
} else {
  for (const s of SECTIONS) {
    const candList = cand.sections && cand.sections[s.key];
    if (!Array.isArray(candList) || !candList.length) { errs.push(`候选缺少板块 ${s.key}`); continue; }
    const picks = plan.picks[s.key];
    if (!Array.isArray(picks) || picks.length !== 10) {
      errs.push(`picks.${s.key} 必须恰好 10 条（当前 ${Array.isArray(picks) ? picks.length : "无"}）`);
      continue;
    }
    const items = [];
    picks.forEach((pk, idx) => {
      const tag = `${s.key}[${idx}]`;
      if (!pk || typeof pk !== "object") { errs.push(`${tag} 应为 {"i":候选下标,"d":"…"}`); return; }
      const i = pk.i;
      if (!Number.isInteger(i) || i < 0 || i >= candList.length) {
        errs.push(`${tag}.i=${JSON.stringify(i)} 越界（候选 ${s.key} 有效下标 0–${candList.length - 1}）`);
        return;
      }
      const c = candList[i];
      if (!c || !c.u || !/^https?:\/\//.test(c.u)) { errs.push(`${tag} 候选 #${i} 缺有效链接`); return; }
      let t = pk.t != null ? String(pk.t).replace(/\s+/g, " ").trim() : String(c.t || "").replace(/\s+/g, " ").trim();
      if (!t) { errs.push(`${tag} 标题为空（候选 #${i} 无标题且未给 t）`); return; }
      if (pk.t == null && t.length > 90) t = t.slice(0, 88) + "…";
      if (t.length > 120) { errs.push(`${tag}.t 过长(${t.length})，请压到 ≤90 字`); return; }
      const d = pk.d != null ? String(pk.d).replace(/\s+/g, " ").trim() : "";
      if (!d) { errs.push(`${tag}.d 缺失`); return; }
      if (d.length > 200) { errs.push(`${tag}.d 过长(${d.length})，请压到 ≤55 字`); return; }
      const src = String(c.s || "").trim();
      if (!src) { errs.push(`${tag} 候选 #${i} 缺来源 s`); return; }
      if (usedUrls.has(c.u)) {
        errs.push(`${tag} 与 ${usedUrls.get(c.u)} 重复使用同一链接（${c.u.slice(0, 60)}…），请改选其它候选下标`);
        return;
      }
      usedUrls.set(c.u, tag);
      items.push({ t, d, u: c.u, s: src });
    });
    if (items.length === 10) outSections.push({ key: s.key, name: s.name, color: s.color, items });
  }
}

if (errs.length) {
  console.log(`APPLY FAIL ${date} 计划有 ${errs.length} 处问题：`);
  errs.slice(0, 40).forEach((e) => console.log("  - " + e));
  console.log("修正 work/plan-" + date + ".json 后重跑：node scripts/apply-day.mjs");
  process.exit(1);
}

const dayObj = { date, weekday, stamp, leads, sections: outSections };
const dayText = JSON.stringify(dayObj, null, 2) + "\n";

const uniq = new Set(usedUrls.keys()).size;
if (dry) {
  console.log(`DRY OK ${date} ${weekday} | 5×10=50 条 | leads 3 | 独立链接 ${uniq}/50 | 预计 ${Buffer.byteLength(dayText, "utf8")}B`);
  console.log("stamp: " + stamp);
  process.exit(0);
}

// ---- 写当日文件 ----
const dayFile = path.join(ROOT, "data", "days", date + ".json");
fs.mkdirSync(path.dirname(dayFile), { recursive: true });
fs.writeFileSync(dayFile, dayText, "utf8");

// ---- 更新索引 ----
const idxFile = path.join(ROOT, "data", "index.json");
let idx = { days: [] };
try { idx = JSON.parse(fs.readFileSync(idxFile, "utf8")); } catch (e) { /* 新建 */ }
let days = (Array.isArray(idx.days) ? idx.days : []).filter((d) => d && d.date !== date);
days.push({ date, weekday });
days = days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date));
days.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
days = days.slice(0, 90);
const newIdx = { latest: days[0].date, updatedAt: new Date().toISOString(), days };
fs.writeFileSync(idxFile, JSON.stringify(newIdx, null, 2) + "\n", "utf8");

// ---- 清理 90 天外的旧文件 ----
const keep = new Set(days.map((d) => d.date));
const dayDir = path.join(ROOT, "data", "days");
let removed = 0;
for (const f of fs.readdirSync(dayDir)) {
  const m = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f);
  if (m && !keep.has(m[1])) { fs.unlinkSync(path.join(dayDir, f)); removed++; }
}

console.log(`APPLIED ${date} ${weekday} | 5×10=50 条 | leads 3 | 独立链接 ${uniq}/50 | ${Buffer.byteLength(dayText, "utf8")}B`);
console.log(`index: latest=${newIdx.latest}, ${days.length} 天${removed ? `, 清理旧文件 ${removed} 个` : ""}`);

// ---- 校验 ----
let ok = true;
try {
  const out = execFileSync(process.execPath, [path.join(ROOT, "scripts", "validate.mjs"), date], { encoding: "utf8" });
  console.log("validate: " + out.trim());
} catch (e) {
  ok = false;
  console.log("validate: FAIL\n" + String((e && (e.stdout || e.stderr || e.message)) || e).trim());
}
process.exit(ok ? 0 : 1);
