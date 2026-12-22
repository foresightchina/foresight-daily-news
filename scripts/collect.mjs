// 抓取当天候选（脚本执行，无 AI 调用、不消耗 WorkBuddy 积分）
// 用法：node scripts/collect.mjs
// 输出：work/candidates-YYYY-MM-DD.json
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const MODEL = "deepseek-flash";

const FEEDS = {
  world: [
    ["新华网·国际", "https://www.news.cn/world/"],
    ["中国新闻网·国际", "https://www.chinanews.com.cn/world/"],
    ["新浪·国际", "https://news.sina.com.cn/world/"],
  ],
  china: [
    ["新华网·时政", "https://www.news.cn/politics/"],
    ["中国政府网", "https://www.gov.cn/"],
    ["国家发展改革委", "https://www.ndrc.gov.cn/"],
    ["国家统计局", "https://www.stats.gov.cn/"],
    ["中国新闻网·国内", "https://www.chinanews.com.cn/china/"],
  ],
  finance: [
    ["新浪财经·滚动", "https://finance.sina.com.cn/roll/"],
    ["东方财富·财经", "https://finance.eastmoney.com/"],
    ["证券时报网", "https://www.stcn.com/"],
  ],
  oil: [
    ["隆众资讯", "https://www.oilchem.net/"],
    ["我的钢铁网·原油", "https://nenghua.mysteel.com/breed/yyzq/"],
    ["我的钢铁网·能化", "https://nenghua.mysteel.com/"],
  ],
  coke: [
    ["我的钢铁网·石油焦", "https://fjcl.mysteel.com/"],
    ["隆众资讯", "https://www.oilchem.net/"],
    ["同花顺·商品情报", "https://goodsfu.10jqka.com.cn/"],
  ],
};

const SECTIONS = [
  { key: "world", name: "世界新闻", color: "#2f6fd0",
    ban: /美食|旅游|天气|星座|体育|球赛|夺冠|演唱会|明星|绯闻/,
    kw: /美国|俄罗斯|乌克兰|中东|以色列|伊朗|沙特|欧盟|日本|韩国|朝鲜|印度|关税|制裁|停火|袭击|大选|北约|联合国|原油出口|能源/ },
  { key: "china", name: "中国新闻", color: "#c0392b",
    ban: /被查|双开|审查调查|受贿|违纪|开除党籍|航天员|乘组|飞天|天宫|发射成功|夺冠|票房|明星|气象|旅游/,
    kw: /国务院|发改委|央行|财政部|商务部|工信部|政策|会议|部署|GDP|CPI|PPI|出口|进口|投资|就业|能源|电力|煤炭|价格|监管|规划/ },
  { key: "finance", name: "财经新闻", color: "#a8761c",
    ban: /涨停|跌停|人气|牛股|龙虎榜|游资|打板/,
    kw: /A股|沪指|上证|深成|创业板|科创板|央行|降息|加息|美联储|汇率|人民币|国债|收益率|大宗|期货|原油|黄金|铜|关税|PMI|社融|MLF|LPR/ },
  { key: "oil", name: "石油行情", color: "#1f6f70",
    ban: /化工焦|冶金焦|焦炭|螺纹|生猪|鸡蛋|涤纶|乙醇|增塑剂|胶带|月报|周报|品牌见面会|会议|论坛/,
    must: /原油|油价|布伦特|WTI|OPEC|欧佩克|成品油|柴油|汽油|燃料油|沥青|船燃|石脑油|炼厂|页岩油|EIA|IEA/,
    kw: /原油|布伦特|WTI|OPEC|欧佩克|成品油|柴油|汽油|油价|炼厂|燃料油|石脑油|页岩油|EIA|IEA/ },
  { key: "coke", name: "石油焦行情", color: "#5f4a9e",
    ban: /化工焦|冶金焦|焦炭|螺纹钢|中厚板|造船|褐皮书|数据局|品牌见面会|席位|预定|月报|周报|论坛|会议|钒合金|钒氮/,
    must: /石油焦|煅烧焦|预焙|阳极|负极|针状焦|生焦|碳素|焦价/,
    kw: /石油焦|煅烧焦|预焙|阳极|负极|焦价|地炼|针状焦|碳素|电解铝|生焦/ },
];

/* ---------------- 基础工具 ---------------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sniffEncoding(buf) {
  const head = new TextDecoder("utf-8").decode(buf.slice(0, 3000));
  const m = head.match(/charset\s*=\s*["']?([\w-]+)/i);
  let enc = m ? m[1].toLowerCase() : "utf-8";
  if (/gb2312|gbk|gb18030/.test(enc)) enc = "gb18030";
  return enc;
}

async function getText(url, retries = 2) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const r = await fetch(url, {
        redirect: "follow",
        headers: {
          "User-Agent": UA,
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "zh-CN,zh;q=0.9",
          "Referer": new URL(url).origin + "/",
        },
      });
      const buf = await r.arrayBuffer();
      let text;
      try { text = new TextDecoder(sniffEncoding(buf)).decode(buf); } catch { text = new TextDecoder("utf-8").decode(buf); }
      if (r.status >= 500 && i < retries) { lastErr = new Error("HTTP " + r.status); await sleep(700); continue; }
      return { status: r.status, text, bytes: buf.byteLength };
    } catch (e) {
      lastErr = e;
      if (i < retries) await sleep(700);
    }
  }
  throw lastErr;
}

function stripTags(s) {
  return s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"').replace(/&#\d+;/g, " ").replace(/\s+/g, " ").trim();
}

const JUNK_TITLE = /^(首页|登录|注册|更多|下载|客户端|English|广告|关于我们|联系我们|网站地图|招聘|隐私|版权|意见反馈|返回顶部|上一页|下一页|手机版|微博|微信)/;
const JUNK_PATH = /\/(report|video|photo|search|tag|special|about|login|register)\//i;

/* 从 URL 里还原发布日期，用于剔除旧闻 */
function dateFromUrl(u) {
  const pats = [
    /\/(20\d{2})\/(\d{1,2})-(\d{1,2})\//,          // 2026/11-26/
    /\/(20\d{2})-(\d{1,2})-(\d{1,2})\//,           // 2026-11-26/
    /\/(20\d{2})(\d{2})(\d{2})\//,                 // 20261126/
    /\b(?:a|content)\/(\d{2})(\d{2})(\d{2})\d{2}\//, // mysteel /a/26112610/
    /\/(\d{2})-(\d{2})(\d{2})-\d{2}-/,              // oilchem 26-1125-16-
  ];
  for (const p of pats) {
    const m = u.match(p);
    if (!m) continue;
    let y, mo, d;
    if (m[1].length === 4) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else { y = 2000 + +m[1]; mo = +m[2]; d = +m[3]; }
    if (y < 2020 || mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  return null;
}

function dateFromText(s) {
  let m = s.match(/(20\d{2})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/(?:^|[^\d])(\d{1,2})-(\d{1,2})(?:[^\d]|$)/);
  if (m) {
    const mo = +m[1], d = +m[2];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      const now = new Date(Date.now() + 8 * 3600e3);
      const y = now.getUTCFullYear();
      return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  return null;
}

/* ---------------- 必应新闻 RSS（补量，日期可靠） ---------------- */
async function bingFeed(query, tag, report) {
  try {
    const r = await fetch("https://www.bing.com/news/search?q=" + encodeURIComponent(query) + "&format=rss&setmkt=zh-CN&setlang=zh", {
      headers: { "User-Agent": UA },
    });
    const xml = await r.text();
    const out = [];
    for (const m of [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 20)) {
      const b = m[1];
      const g = (t) => {
        const x = b.match(new RegExp("<" + t + ">([\\s\\S]*?)<\\/" + t + ">"));
        return x ? x[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim() : "";
      };
      const title = g("title");
      let link = g("link");
      if (!title || !link) continue;
      try {
        const uu = new URL(link);
        const real = uu.searchParams.get("url");
        if (real) link = decodeURIComponent(real);
      } catch {}
      const d = new Date(g("pubDate"));
      const ds = isNaN(d) ? null : new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
      out.push({ t: stripTags(title).slice(0, 80), u: link, s: tag, d: ds });
    }
    report.push(`bing/${query}: ${out.length}条`);
    return out;
  } catch (e) {
    report.push(`bing/${query}: ERR ${String(e.message || e).slice(0, 40)}`);
    return [];
  }
}

/* ---------------- 抓候选 ---------------- */
async function collect(section, report) {
  const feeds = FEEDS[section.key] || [];
  const byTitle = new Map();

  // 石油焦与石油板块量少，用必应新闻补量
  const extra = [];
  if (section.key === "coke") {
    extra.push(...(await bingFeed("石油焦", "必应·石油焦", report)));
    extra.push(...(await bingFeed("石油焦 价格 地炼", "必应·石油焦价格", report)));
  }
  if (section.key === "oil") {
    extra.push(...(await bingFeed("原油 价格 布伦特", "必应·原油", report)));
  }

  const accept = (t, u, hard) => {
    if (!t || t.length < 10 || t.length > 80) return false;
    if (JUNK_TITLE.test(t)) return false;
    if (/(登录|注册|下载|客户端|广告|招聘|隐私|版权|版权声明)/.test(t) && t.length < 18) return false;
    if (/^(价格日报|日报|周报|月报)/.test(t) || /价格日报发布|日报发布/.test(t)) return false;
    if (section.ban && section.ban.test(t) && !/石油焦/.test(t)) return false;
    if (hard && section.must && !section.must.test(t)) return false;
    if (!/^https?:/.test(u)) return false;
    if (/\.(jpg|jpeg|png|gif|css|js|pdf|zip|mp4)(\?|$)/i.test(u)) return false;
    if (/bing\.com\/news\/apiclick/i.test(u)) return false;
    if (/\/hot\//.test(u)) return false; // 排除长期聚合页（常混入往年旧文）
    if (JUNK_PATH.test(u)) return false;
    return true;
  };

  await Promise.all(feeds.map(async ([name, url]) => {
    try {
      const { status, text, bytes } = await getText(url);
      if (status !== 200 || bytes < 2000) { report.push(`${section.key}/${name}: HTTP ${status} ${bytes}B`); return; }
      const re = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi;
      let m, n = 0;
      while ((m = re.exec(text))) {
        const t = stripTags(m[2]);
        let u;
        try { u = new URL(m[1], url).toString(); } catch { continue; }
        if (u.split("/").length < 4) continue;
        if (!accept(t, u, false)) continue;
        const key = t.replace(/[\s【】\[\]]/g, "").slice(0, 20);
        if (byTitle.has(key)) continue;
        const ctx = stripTags(text.slice(Math.max(0, m.index - 150), m.index + 200));
        byTitle.set(key, { t, u, s: name, d: dateFromUrl(u) || dateFromText(ctx) || dateFromText(t) });
        n++;
      }
      report.push(`${section.key}/${name}: OK ${n}条`);
    } catch (e) {
      report.push(`${section.key}/${name}: ERR ${String(e.message || e).slice(0, 50)}`);
    }
  }));

  for (const c of extra) {
    if (!accept(c.t, c.u, false)) continue;
    const key = c.t.replace(/[\s【】\[\]]/g, "").slice(0, 20);
    if (!byTitle.has(key)) byTitle.set(key, c);
  }

  let list = [...byTitle.values()];

  // 两段式：先按强制主题过滤；命中过少则放宽到只做负面过滤，避免整栏空白
  if (section.must) {
    const strict = list.filter((c) => section.must.test(c.t));
    if (strict.length >= 8) {
      list = strict;
      report.push(`${section.key}: 主题命中 ${strict.length} 条`);
    } else {
      report.push(`${section.key}: 主题仅 ${strict.length} 条，放宽为宽口径`);
    }
  }

  // 只保留近 3 天；无日期的保留但降权
  const cutoff = new Date(Date.now() + 8 * 3600e3 - 3 * 86400e3).toISOString().slice(0, 10);
  const fresh = list.filter((c) => !c.d || c.d >= cutoff);
  const dropped = list.length - fresh.length;
  if (dropped > 0) report.push(`${section.key}: 剔除旧闻 ${dropped} 条`);

  // 相关度排序：命中关键词多者优先，同日期的按有无日期
  const score = (c) => {
    let s = 0;
    if (section.kw.test(c.t)) s += 10;
    const hits = (c.t.match(section.kw) || []).length;
    s += Math.min(hits, 4) * 2;
    if (c.d) s += 3;
    // 石油焦：正题（石油焦/煅烧焦/焦价）优先于负极/石墨下游快讯
    if (section.key === "coke") {
      if (/石油焦|煅烧焦|焦价|针状焦|预焙/.test(c.t)) s += 14;
      else if (/石墨|负极/.test(c.t)) s += 1;
    }
    // 石油：原油/成品油直接相关优先
    if (section.key === "oil" && /原油|布伦特|WTI|OPEC|欧佩克|成品油|柴油|汽油|EIA|IEA/.test(c.t)) s += 6;
    return s;
  };
  fresh.sort((a, b) => score(b) - score(a) || (b.d || "").localeCompare(a.d || ""));
  return fresh.slice(0, 24);
}

/* ---------------- 行情事实 ---------------- */
async function marketFacts(report) {
  const facts = [];

  // A股指数：东财为主，新浪为备
  let gotIndex = false;
  for (let i = 0; i < 2 && !gotIndex; i++) {
    try {
      const r = await fetch("https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=1.000001,0.399001,0.399006&fields=f2,f3,f4,f12,f14", {
        headers: { "User-Agent": UA, "Referer": "https://quote.eastmoney.com/" },
      });
      const j = await r.json();
      const diff = j?.data?.diff || [];
      if (diff.length) {
        diff.forEach((d) => facts.push(`${d.f14} ${d.f2} 点，涨跌幅 ${d.f3}%（${d.f4 > 0 ? "+" : ""}${d.f4} 点）`));
        gotIndex = true;
        report.push("行情/东财: OK");
      }
    } catch (e) { if (i === 1) report.push("行情/东财: ERR " + String(e.message || e).slice(0, 40)); await sleep(500); }
  }
  if (!gotIndex) {
    try {
      const r = await fetch("https://hq.sinajs.cn/list=s_sh000001,s_sz399001,s_sz399006", {
        headers: { "User-Agent": UA, "Referer": "https://finance.sina.com.cn/" },
      });
      const t = new TextDecoder("gb18030").decode(await r.arrayBuffer());
      const rows = [...t.matchAll(/hq_str_s_(\w+)="([^"]*)"/g)];
      if (rows.length) {
        rows.forEach(([, , v]) => {
          const p = v.split(",");
          if (p.length > 3) facts.push(`${p[0]} ${p[1]} 点，涨跌幅 ${p[3]}%`);
        });
        report.push("行情/新浪: OK（东财失败已回退）");
      }
    } catch (e) { report.push("行情/新浪: ERR " + String(e.message || e).slice(0, 40)); }
  }

  // 油价：新浪外盘期货（hf_CL=WTI，hf_OIL=布伦特）
  try {
    const r = await fetch("https://hq.sinajs.cn/list=hf_CL,hf_OIL", {
      headers: { "User-Agent": UA, "Referer": "https://finance.sina.com.cn/" },
    });
    const t = new TextDecoder("gb18030").decode(await r.arrayBuffer());
    const rows = [...t.matchAll(/hq_str_hf_(CL|OIL)="([^"]*)"/g)];
    for (const [, code, v] of rows) {
      const p = v.split(",");
      const cur = parseFloat(p[0]);
      const prev = parseFloat(p[7]);
      const label = code === "CL" ? "WTI原油" : "布伦特原油";
      if (!isFinite(cur)) continue;
      const chg = isFinite(prev) && prev > 0 ? ((cur - prev) / prev) * 100 : null;
      facts.push(
        `${label} ${cur.toFixed(2)} 美元/桶` +
          (chg !== null ? `，较前收盘 ${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%` : "") +
          (p[6] ? `（${p[6]} 北京时间）` : "")
      );
      report.push(`行情/${label}: OK`);
    }
  } catch (e) { report.push("行情/新浪外盘: ERR " + String(e.message || e).slice(0, 40)); }

  return facts;
}

/* ---------------- 石油焦正文材料（跟进去抓真价） ---------------- */
async function cokeMaterial(cands, report) {
  const out = [];
  const targets = [];

  // 候选里与石油焦相关的正文（排除 /hot/ 长期聚合页）
  cands.filter((c) => /石油焦|煅烧|预焙|阳极|负极|焦价|针状焦/.test(c.t) && !/\/hot\//.test(c.u)).slice(0, 4)
    .forEach((c) => targets.push({ u: c.u, s: c.s }));

  // 同花顺「大宗商品情报」每日一篇，含逐条现货报价，固定补进来
  try {
    const list = await getText("https://goodsfu.10jqka.com.cn/", 1);
    const m = list.text.match(/href="(https?:\/\/goodsfu\.10jqka\.com\.cn\/\d{8}\/c\d+\.shtml)"/);
    if (m) targets.push({ u: m[1], s: "同花顺·大宗商品情报" });
  } catch (e) { report.push("材料/同花顺列表: ERR"); }

  await Promise.all(targets.map(async (t) => {
    try {
      const { status, text } = await getText(t.u, 1);
      if (status !== 200) { report.push(`材料/${t.s}: HTTP ${status}`); return; }
      const plain = stripTags(text.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " "));
      const sents = plain.split(/(?<=[。；])/).filter((s) =>
        /元\/吨|均价|上调|下调|涨|跌|报价|开工/.test(s) && /石油焦|煅烧焦|针状焦|预焙|阳极|负极/.test(s) &&
        s.length > 12 && s.length < 140);
      sents.slice(0, 6).forEach((s) => out.push({ text: s.trim(), u: t.u, s: t.s }));
      report.push(`材料/${t.s}: ${Math.min(sents.length, 6)}句`);
    } catch (e) { report.push(`材料/${t.s}: ERR ${String(e.message || e).slice(0, 30)}`); }
  }));

  const seen = new Set();
  return out.filter((o) => !seen.has(o.text) && seen.add(o.text)).slice(0, 14);
}



/* ---------------- 入口 ---------------- */
function bjNow() {
  const d = new Date(Date.now() + 8 * 3600e3);
  return {
    date: d.toISOString().slice(0, 10),
    weekday: "周" + "日一二三四五六"[d.getUTCDay()],
    hhmm: String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0"),
  };
}

async function main() {
  const t0 = Date.now();
  const report = [];
  const { date, weekday, hhmm } = bjNow();
  const cands = {};
  for (const s of SECTIONS) cands[s.key] = await collect(s, report);
  // 跨板块按 URL 去重：同一篇文章只留在最靠前的板块（world→china→finance→oil→coke）。
  // 板块内去重挡不住跨板块撞链；2026-12-22 实测：隆众能化早读同时进了 oil 与 coke，
  // 模型各选一次（下标不同但 URL 相同），apply-day 的「50 条独立链接」校验让整期作废。
  const seenUrl = new Set();
  for (const s of SECTIONS) {
    const before = cands[s.key].length;
    cands[s.key] = cands[s.key].filter((c) => {
      const u = String(c.u || "").trim();
      if (!u) return true;
      if (seenUrl.has(u)) return false;
      seenUrl.add(u);
      return true;
    });
    const dropped = before - cands[s.key].length;
    if (dropped) report.push(`${s.key}: 跨板块去重移除 ${dropped} 条`);
  }
  const facts = await marketFacts(report);
  const material = await cokeMaterial(cands.coke, report);

  const out = {
    date,
    weekday,
    hhmm,
    generatedAt: new Date().toISOString(),
    counts: Object.fromEntries(SECTIONS.map((s) => [s.key, cands[s.key].length])),
    facts,
    material,
    sections: cands,
    report,
  };
  const dir = path.join(ROOT, "work");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `candidates-${date}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n", "utf8");

  // 精简候选：只给模型看 i/t/d。URL/来源(s/u)由 apply-day 按 i 从完整候选回填，模型用不到。
  // 保留全部 24 条选择空间，体积约为完整版的 1/2 —— 模型读入减半，质量不受影响。
  const brief = {
    date, weekday, hhmm,
    facts, material,
    sections: Object.fromEntries(SECTIONS.map((s) => [
      s.key, cands[s.key].map((c, i) => ({ i, t: c.t, d: c.d }))
    ])),
  };
  const briefFile = path.join(dir, `brief-${date}.json`);
  fs.writeFileSync(briefFile, JSON.stringify(brief, null, 1) + "\n", "utf8");

  const errs = report.filter((r) => /ERR|HTTP [45]\d\d|放宽|不足/.test(r));
  console.log(`candidates: ${file} (${fs.statSync(file).size}B) ms=${Date.now() - t0}`);
  console.log(`brief:      ${briefFile} (${fs.statSync(briefFile).size}B) <- 模型只读此份`);
  console.log("counts:", JSON.stringify(out.counts));
  console.log(`facts=${facts.length} material=${material.length}`);
  if (errs.length) console.log("warnings://n  " + errs.join("\n  "));
}

main().catch((e) => {
  console.error("collect failed:", e && e.stack || e);
  process.exit(1);
});
