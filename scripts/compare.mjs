// 质量对拷：比较 DeepSeek 生成的 plan 与 WorkBuddy 版 plan
// 用法：node scripts/compare.mjs <date> <deepseek-plan-path>
// 输出：覆盖率、数字密度、判断长度、主线长度的逐项对比
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const date = process.argv[2];
const dsPath = process.argv[3];
if (!date || !dsPath) {
  console.error("用法: node scripts/compare.mjs <date> <deepseek-plan-path>");
  process.exit(1);
}
const wbPlan = JSON.parse(fs.readFileSync(path.join(ROOT, "work", `wb-plan-${date}.json`), "utf8"));
const dsPlan = JSON.parse(fs.readFileSync(path.resolve(dsPath), "utf8"));

const nums = (s) => (String(s || "").match(/\d/g) || []).length;
function stats(plan) {
  const out = { sections: {}, leads: [] };
  for (const k of ["world", "china", "finance", "oil", "coke"]) {
    const picks = plan.picks?.[k] || [];
    out.sections[k] = {
      n: picks.length,
      avgDlen: picks.length ? (picks.reduce((a, p) => a + (p.d || "").length, 0) / picks.length).toFixed(1) : 0,
      avgNums: picks.length ? (picks.reduce((a, p) => a + nums(p.d), 0) / picks.length).toFixed(1) : 0,
      zeroNum: picks.filter((p) => nums(p.d) === 0).length,
    };
  }
  out.leads = (plan.leads || []).map((l) => {
    const t = typeof l === "string" ? l : l.k || "";
    return { len: t.length, nums: nums(t) };
  });
  return out;
}
const a = stats(wbPlan), b = stats(dsPlan);
console.log("=== WorkBuddy 版 vs DeepSeek 版 ===");
for (const k of ["world", "china", "finance", "oil", "coke"]) {
  const x = a.sections[k], y = b.sections[k];
  console.log(`${k.padEnd(8)} 条数 ${x.n}/${y.n} | 判断长度 ${x.avgDlen}/${y.avgDlen} | 数字密度 ${x.avgNums}/${y.avgNums} | 零数字条 ${x.zeroNum}/${y.zeroNum}`);
}
console.log("主线:", a.leads.map((l) => `${l.len}字/${l.nums}数字`).join(", "), "VS", b.leads.map((l) => `${l.len}字/${l.nums}数字`).join(", "));
