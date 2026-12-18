// 用 DeepSeek 读精简候选 work/brief-<date>.json，生成精简计划 work/plan-<date>.json
// 判断规则与 WorkBuddy 自动化提示词逐条对齐；输出格式严格匹配 apply-day.mjs 期望
// 用法：DEEPSEEK_API_KEY=xxx node scripts/generate.mjs [YYYY-MM-DD]
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const API = "https://api.deepseek.com/chat/completions";
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";
const KEY = process.env.DEEPSEEK_API_KEY;

const args = process.argv.slice(2);
const argDate = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const bj = new Date(Date.now() + 8 * 3600e3);
const today = bj.toISOString().slice(0, 10);
const hhmm = String(bj.getUTCHours()).padStart(2, "0") + ":" + String(bj.getUTCMinutes()).padStart(2, "0");
const date = argDate || today;

const WD = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const weekday = WD[new Date(date + "T12:00:00+08:00").getDay()];
const early = (() => {
  const h = Number(hhmm.slice(0, 2));
  return h < 15;
})();

if (!KEY) {
  console.error("GEN FAIL: 缺少 DEEPSEEK_API_KEY 环境变量");
  process.exit(1);
}
const briefFile = path.join(ROOT, "work", `brief-${date}.json`);
if (!fs.existsSync(briefFile)) {
  console.error(`GEN FAIL: 找不到 ${path.relative(ROOT, briefFile)}，请先跑 collect.mjs`);
  process.exit(1);
}
let brief;
try { brief = JSON.parse(fs.readFileSync(briefFile, "utf8")); }
catch (e) { console.error("GEN FAIL: brief 解析失败 " + e.message); process.exit(1); }

// ---- system：与 WorkBuddy 提示词规则逐条对齐 ----
const system = `你是大宗商品与宏观研究员，为一位做大宗贸易的读者编写每日简报。铁律：
1. 只能使用我给的候选条目与行情事实，不得引入候选中不存在的事件、数字、机构名、价格。
2. 每条必须写候选下标 i（0 起）。标题默认沿用候选标题，不要空话套话；确需精简时才写 "t"（≤90 字）。
3. "d" 只写 1 句因果或影响判断（≤55 字），不复述标题；与大宗商品无关联就写"无直接传导"，信息不足写"暂无公开信源"。绝不编造。
4. 优先选日期为今日或昨日的条目；标注"日期不详"的可选，但不得选明显过期事件。
5. 每条判断尽量含具体数字；同一候选下标全站只能用一次（50 条不重复）。
6. 石油板块优先原油/成品油/OPEC/EIA；石油焦板块优先石油焦/煅烧焦/焦价，负极/石墨补位但尽量≤3 条。
7. 三条主线正文须含具体数字与因果链（70–110 字），小标题 ≤12 字。
8. 只输出 JSON，不要任何解释文字、不要 markdown 代码围栏。`;

function buildPrompt(keys, withLeads) {
  const blocks = [];
  for (const k of keys) {
    const arr = brief.sections[k] || [];
    const lines = arr.map((c) => `${c.i}: ${c.t} | ${c.d || "日期不详"}`);
    blocks.push(`\n### ${k} 候选（${arr.length} 条）：\n${lines.join("\n")}`);
  }
  const facts = (brief.facts || []).join("\n") || "（今日行情接口未连通，不要写具体点位）";
  const material = (brief.material || []).length
    ? brief.material.map((m) => `（${m.s || "来源"}）${m.text || m.t || ""}`).join("\n")
    : "（今日未抓到石油焦正文，此时须写「暂无公开信源」，不得推测价格）";
  const stamp = `数据截至 ${date} ${hhmm}（北京时间）｜ 数据窗口 过去24小时${early ? "（盘中/午间，非全天收盘）" : ""}`;
  return `今天是 ${date}（${weekday}）。请为下面 ${keys.length} 个板块各选 10 条，${withLeads ? "并写三条今日主线。" : "本批不写主线。"}

【真实行情（可直接引用，注意盘中/收盘口径）】
${facts}

【石油焦原文摘录（提炼价格/调价时注明口径）】
${material}

【候选条目】
${blocks.join("\n")}

输出严格 JSON（字段一致，不要多余文字）：
{
  "stamp": "${stamp}",
  "leads": ${withLeads ? '["<b>≤12字小标题</b>正文70-110字，含具体数字与因果", "...", "..."]' : "[]"},
  "picks": {
${keys.map((k) => `    "${k}": [{"i": 候选下标0-23, "d": "≤55字因果判断"}, …共10条]`).join(",\n")}
  }
}`;
}

function parseJSON(s) {
  if (!s) throw new Error("empty model output");
  let t = s.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b < 0) throw new Error("no json object");
  return JSON.parse(t.slice(a, b + 1));
}

async function ask(system, user, maxTokens) {
  const r = await fetch(API, {
    method: "POST",
    headers: { Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      temperature: 0.3,
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`DeepSeek ${r.status} ${JSON.stringify(j).slice(0, 160)}`);
  const content = j.choices?.[0]?.message?.content || "";
  return { content, usage: j.usage || {} };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chunks = [["world", "china"], ["finance", "oil"], ["coke"]]; // 分三批，控制输出长度
const merged = { date, stamp: `数据截至 ${date} ${hhmm}（北京时间）｜ 数据窗口 过去24小时${early ? "（盘中/午间，非全天收盘）" : ""}`, leads: [], picks: {} };
let usageTotal = { prompt_tokens: 0, completion_tokens: 0 };

for (const keys of chunks) {
  const withLeads = keys.includes("coke");
  let parsed = null;
  for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
    try {
      const { content, usage } = await ask(system, buildPrompt(keys, withLeads), attempt === 0 ? 6000 : 10000);
      usageTotal.prompt_tokens += usage.prompt_tokens || 0;
      usageTotal.completion_tokens += usage.completion_tokens || 0;
      parsed = parseJSON(content);
      const short = keys.filter((k) => k !== "coke" && (parsed?.picks?.[k]?.length || 0) < 8);
      if (short.length) {
        console.error(`${keys.join("+")} 不完整(${keys.map((k) => (parsed?.picks?.[k]?.length || 0)).join("/")})，重试`);
        parsed = null;
        await sleep(600);
        continue;
      }
      console.log(`${keys.join("+")}: OK, out=${usage.completion_tokens || 0} tokens`);
    } catch (e) {
      console.error(`${keys.join("+")} 第${attempt + 1}次失败: ${String(e.message || e).slice(0, 100)}`);
      await sleep(800);
    }
  }
  if (parsed) {
    Object.assign(merged.picks, parsed.picks || {});
    if (withLeads) merged.leads = parsed.leads || [];
    if (parsed.stamp) merged.stamp = parsed.stamp;
  } else {
    console.error(`GEN FAIL: ${keys.join("+")} 两批均未成功，终止`);
    process.exit(1);
  }
}

const planFile = path.join(ROOT, "work", `plan-${date}.json`);
fs.writeFileSync(planFile, JSON.stringify(merged, null, 2) + "\n", "utf8");
console.log(`GEN OK: ${path.relative(ROOT, planFile)} (${fs.statSync(planFile).size}B)`);
console.log(`用量: 输入 ${usageTotal.prompt_tokens}, 输出 ${usageTotal.completion_tokens} tokens`);
