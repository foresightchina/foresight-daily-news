// 线上巡检：核对「Foresight 每日要闻」新流程是否按规范更新（只读，不改任何文件）
// 用法：node scripts/check-live.mjs
// 退出码：0 = PASS（含周末无更新），1 = FAIL
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const BASE = process.env.SITE_BASE || "https://foresightchina.github.io/foresight-daily-news";
const SC = process.env.SITE_SC || "";

const bj = new Date(Date.now() + 8 * 3600e3);
const today = bj.toISOString().slice(0, 10);
const WD = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const weekday = WD[bj.getUTCDay()];
const hhmm = String(bj.getUTCHours()).padStart(2, "0") + ":" + String(bj.getUTCMinutes()).padStart(2, "0");
const isWeekend = bj.getUTCDay() === 0 || bj.getUTCDay() === 6;

const lines = [];
const fails = [];
const warns = [];
const ok = (m) => lines.push("[OK] " + m);
const warn = (m) => { warns.push(m); lines.push("[WARN] " + m); };
const fail = (m) => { fails.push(m); lines.push("[FAIL] " + m); };

async function get(url, asJson) {
  const t0 = Date.now();
  const r = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { "User-Agent": "Mozilla/5.0 check-live" } });
  const buf = Buffer.from(await r.arrayBuffer());
  const ms = Date.now() - t0;
  if (!r.ok) throw new Error(`HTTP ${r.status} (${buf.length}B, ${ms}ms)`);
  return { status: r.status, bytes: buf.length, ms, json: asJson ? JSON.parse(buf.toString("utf8")) : buf.toString("utf8") };
}

const needKeys = ["world", "china", "finance", "oil", "coke"];

function validateDay(day, date) {
  const errs = [];
  const expWd = WD[new Date(date + "T12:00:00+08:00").getDay()];
  if (day.date !== date) errs.push(`date=${day.date} 与 ${date} 不一致`);
  if (day.weekday !== expWd) errs.push(`weekday=${day.weekday} 应为 ${expWd}`);
  if (!day.stamp || !String(day.stamp).includes(date)) errs.push("stamp 缺失或不含当日日期");
  if (!Array.isArray(day.leads) || day.leads.length !== 3) errs.push(`leads 数量=${day.leads ? day.leads.length : 0}（应 3）`);
  else day.leads.forEach((l, i) => {
    const k = String((l && l.k) || "");
    if (k.length < 12) errs.push(`leads[${i}].k 过短`);
    if (!/<b>/.test(k)) errs.push(`leads[${i}].k 缺 <b> 小标题`);
    if (k.length > 1500) errs.push(`leads[${i}].k 过长(${k.length})`);
  });
  if (!Array.isArray(day.sections) || day.sections.map((s) => s.key).join(",") !== needKeys.join(",")) {
    errs.push("sections 键/顺序不符（应 world,china,finance,oil,coke）");
  } else {
    for (const s of day.sections) {
      if (!s.name || !s.color) errs.push(`板块 ${s.key} 缺 name/color`);
      if (!Array.isArray(s.items) || s.items.length !== 10) errs.push(`板块 ${s.key} 条数=${s.items ? s.items.length : 0}（应 10）`);
      (s.items || []).forEach((it, i) => {
        const tag = `${s.key}[${i}]`;
        for (const f of ["t", "d", "u", "s"]) if (!it || typeof it[f] !== "string" || !it[f]) errs.push(`${tag}.${f} 缺失`);
        if (it && it.u && !/^https?:\/\//.test(it.u)) errs.push(`${tag}.u 非 http 链接`);
      });
    }
  }
  return errs;
}

async function main() {
  const head = `巡检时间 ${today} ${weekday} ${hhmm}（北京时间）`;

  // 1) 首页
  try {
    const home = await get(`${BASE}/?${SC}`, false);
    const html = home.json;
    if (home.bytes > 25000) fail(`首页 ${home.bytes}B 偏大（应为轻量页 <25KB；可能又被写入了内嵌数据）`);
    else if (!html.includes("data/index.json")) fail(`首页未引用 data/index.json（${home.bytes}B）`);
    else ok(`首页 ${home.bytes}B，${home.ms}ms，动态加载模式`);
    if (/const DATA\s*=\s*\[\s*\{/.test(html)) fail("首页又出现内嵌 const DATA 大数组");
  } catch (e) {
    fail("首页不可访问: " + e.message);
  }

  // 2) 索引
  let idx = null;
  try {
    idx = (await get(`${BASE}/data/index.json?${SC}`, true)).json;
    const latest = idx.days && idx.days[0] && idx.days[0].date;
    const up = idx.updatedAt ? new Date(new Date(idx.updatedAt).getTime() + 8 * 3600e3).toISOString().slice(11, 16) : "?";
    if (isWeekend) {
      if (!latest) fail("索引为空");
      else ok(`索引最新 ${latest}（更新于北京时间 ${up}）；周末无更新计划`);
    } else if (latest !== today) {
      fail(`索引最新=${latest}，期望今日 ${today}（9:00 更新可能未运行/未部署）`);
    } else {
      ok(`索引最新 ${today}（更新于北京时间 ${up}），days 共 ${idx.days.length} 天`);
    }
    if (idx.days && new Set(idx.days.map((d) => d.date)).size !== idx.days.length) warn("索引中存在重复日期");
  } catch (e) {
    fail("data/index.json 读取失败: " + e.message);
  }

  if (isWeekend) {
    console.log(head);
    console.log(lines.join("\n"));
    console.log(`RESULT: ${fails.length ? "FAIL" : "PASS"}${fails.length ? "（" + fails.length + " 项失败）" : "（周末，无当日更新属正常）"}`);
    process.exit(fails.length ? 1 : 0);
  }

  // 3) 当日数据（线上）
  let day = null;
  try {
    day = (await get(`${BASE}/data/days/${today}.json?${SC}`, true)).json;
    const errs = validateDay(day, today);
    if (errs.length) errs.slice(0, 12).forEach((e) => fail("线上当日数据: " + e));
    else {
      const urls = day.sections.flatMap((s) => s.items.map((i) => i.u));
      ok(`线上当日数据 5 板块×10=50 条，leads 3，独立链接 ${new Set(urls).size}/${urls.length}`);
    }
    lines.push("[INFO] stamp: " + String(day.stamp || "").slice(0, 140));
    if (day.leads && day.leads[0]) {
      lines.push("[INFO] 主线1: " + String(day.leads[0].k).replace(/<[^>]+>/g, "").slice(0, 90));
    }
  } catch (e) {
    fail(`线上当日数据 data/days/${today}.json 读取失败: ` + e.message);
  }

  // 4) 本地文件与索引一致性（部署目录即项目根目录）
  const localFile = path.join(ROOT, "data", "days", today + ".json");
  if (fs.existsSync(localFile)) {
    if (day) {
      try {
        const local = JSON.parse(fs.readFileSync(localFile, "utf8"));
        if (JSON.stringify(local) !== JSON.stringify(day)) warn("本地当日 JSON 与线上内容不一致（可能线上是旧版或本地未重新部署）");
        else ok("本地当日 JSON 与线上一致");
      } catch (e) {
        fail("本地当日 JSON 解析失败: " + e.message);
      }
    }
  } else {
    warn(`本地缺 data/days/${today}.json（线上已有则可能由其他目录部署）`);
  }

  console.log(head);
  console.log(lines.join("\n"));
  console.log(`RESULT: ${fails.length ? "FAIL" : "PASS"}${fails.length ? `（${fails.length} 项失败${warns.length ? "，" + warns.length + " 项提醒" : ""}）` : warns.length ? `（${warns.length} 项提醒）` : "（全部通过）"}`);
  process.exit(fails.length ? 1 : 0);
}

main().catch((e) => {
  console.log(`RESULT: FAIL（巡检脚本异常: ${e && e.message || e}）`);
  process.exit(2);
});
