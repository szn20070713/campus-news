#!/usr/bin/env node
/**
 * 西译快讯：抓学校官网 / 教务处 / 学生处的公开新闻通知，生成一个能搜的静态页面。
 *
 *   node campus-news/build.mjs
 *
 * 只读公开网页，不登录、不碰账号。输出 campus-news/index.html 和 data.json。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

const SOURCES = [
  { id: 'news', name: '西译新闻', url: 'http://www.xafy.edu.cn/xwzx/zhxw.htm', color: '#4C66ED' },
  { id: 'notice', name: '通知公告', url: 'http://www.xafy.edu.cn/xwzx/tzgg.htm', color: '#9E5CE0' },
  { id: 'jwc', name: '教务处', url: 'https://jwc.xafy.edu.cn/', color: '#21997F' },
  // 学生处列表页不写日期，只能进文章页取
  { id: 'xgb', name: '学生处', url: 'https://xgb.xafy.edu.cn/', color: '#E66B3D', dateFromArticle: true },
];

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const TIMEOUT = 20000;

const pad = (n) => String(n).padStart(2, '0');

function clean(fragment) {
  return fragment
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 各站日期写法不同：2026-11-27 / 11-30 / <em>18</em>2026.11 */
function findDate(text) {
  let m = text.match(/<em>\s*(\d{1,2})\s*<\/em>\s*(\d{4})\.(\d{1,2})/);
  if (m) return `${m[2]}-${pad(m[3])}-${pad(m[1])}`;

  m = text.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;

  m = text.match(/(?<!\d)(\d{1,2})[-/.](\d{1,2})(?!\d)/);
  if (m) {
    const month = Number(m[1]);
    const day = Number(m[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const now = new Date();
      const year = month > now.getMonth() + 1 ? now.getFullYear() - 1 : now.getFullYear();
      return `${year}-${pad(month)}-${pad(day)}`;
    }
  }
  return '';
}

function parseList(html, baseUrl, source) {
  const items = [];
  const seen = new Set();
  const pattern = /<a\b[^>]*href=["']([^"']*(?:info\/|content\/)[^"']*)["'][^>]*>([\s\S]{0,1200}?)<\/a>/gi;
  let match;

  while ((match = pattern.exec(html))) {
    const href = match[1];
    const inner = match[2];

    const attrTitle = (match[0].match(/\btitle=["']([^"']{6,})["']/) || [])[1];
    const heading = (inner.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i) || [])[1];
    let title = clean(attrTitle || heading || inner);
    if (!title || title.length < 8) continue;
    if (/^(首页|上一页|下一页|尾页|更多|返回|登录|查看详情)$/.test(title)) continue;
    if (title.length > 90) title = title.slice(0, 88) + '…';

    const url = new URL(href, baseUrl).href;
    if (seen.has(url)) continue;
    seen.add(url);

    let date = findDate(inner);
    if (!date && !source.dateFromArticle) {
      const around = html.slice(Math.max(0, match.index - 600), match.index + match[0].length + 200);
      date = findDate(around);
    }

    items.push({ title, url, date, source: source.id });
  }
  return items;
}

async function loadSource(source) {
  try {
    const response = await fetch(source.url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const buffer = await response.arrayBuffer();
    let html = new TextDecoder('utf-8').decode(buffer);
    if ((html.match(/\uFFFD/g) || []).length > 50) {
      html = new TextDecoder('gbk').decode(buffer);
    }
    const items = parseList(html, response.url || source.url, source);
    console.log(`${source.name}: ${items.length} 条`);
    return items;
  } catch (error) {
    console.log(`${source.name}: 抓取失败（${error.message}）`);
    return [];
  }
}

/** 进文章页补齐日期 + 摘要，供搜索用。 */
async function enrich(items) {
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const item = items[cursor++];
      try {
        const response = await fetch(item.url, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(TIMEOUT),
        });
        if (!response.ok) continue;
        const html = await response.text();

        if (!item.date) {
          const labeled = html.match(/(?:发布日期|发布时间|发表时间)[:：]\s*(20\d{2}[-/.]\d{1,2}[-/.]\d{1,2})/);
          const found = labeled ? labeled[1] : (html.match(/20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}/) || [])[0];
          if (found) item.date = findDate(found);
        }

        const start = html.search(/id="vsb_content|v_news_content|content-con/);
        const tagEnd = start >= 0 ? html.indexOf('>', start) : -1;
        const body = clean(tagEnd >= 0 ? html.slice(tagEnd + 1, tagEnd + 14000) : html.slice(0, 14000));
        let summary = body.replace(item.title, '').replace(/^[\s\-—_]*/, '');
        // 有些通知只有附件，正文区紧跟着就是页面导航，直接砍掉
        const nav = summary.search(/上一条：|下一条：|联系地址：/);
        if (nav >= 0) summary = summary.slice(0, nav);
        summary = summary.replace(/^附件【[^】]*】[\s\S]{0,30}?次\s*/, '').trim();
        item.summary = summary.length >= 25 ? summary.slice(0, 200) : '';
      } catch {
        // 单篇失败不影响整体
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}

const esc = (text) => String(text)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function dayLabel(date) {
  const now = new Date();
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (date === iso(now)) return '今天';
  if (date === iso(new Date(now.getTime() - 86400000))) return '昨天';
  const [, m, d] = date.split('-');
  return `${Number(m)} 月 ${Number(d)} 日`;
}

const all = (await Promise.all(SOURCES.map(loadSource))).flat();
console.log(`补齐正文…（${all.length} 篇）`);
await enrich(all);

all.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.title.localeCompare(b.title));

const byDate = new Map();
for (const item of all) {
  const key = item.date || '0000-00-00';
  if (!byDate.has(key)) byDate.set(key, []);
  byDate.get(key).push(item);
}

const updated = new Date().toLocaleString('zh-CN', {
  hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

const sections = [...byDate.entries()].map(([date, items]) => `
  <section class="day">
    <h2><span>${date === '0000-00-00' ? '日期不明' : dayLabel(date)}</span><em>${items.length} 条</em></h2>
    ${items.map((item) => {
      const source = SOURCES.find((s) => s.id === item.source);
      const haystack = `${item.title} ${item.summary || ''}`.toLowerCase();
      return `<a class="item" href="${esc(item.url)}" target="_blank" rel="noopener"
        data-k="${esc(haystack)}" data-s="${esc(item.source)}">
        <span class="tag" style="--tone:${source?.color || '#888'}">${esc(source?.name || '其他')}</span>
        <span class="body">
          <span class="title">${esc(item.title)}</span>
          ${item.summary ? `<span class="sum">${esc(item.summary.slice(0, 70))}…</span>` : ''}
        </span>
      </a>`;
    }).join('')}
  </section>
`).join('');

const html = `<!DOCTYPE html>
<html lang="zh-Hans">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#F5F5F7" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0D0E12" media="(prefers-color-scheme: dark)">
<title>西译快讯</title>
<style>
  :root {
    --paper:#f5f5f7; --surface:#fff; --ink:#111216; --muted:#8a8f9a;
    --line:rgba(17,18,22,.08); --accent:#4c66ed;
    color-scheme: light dark;
  }
  @media (prefers-color-scheme: dark) {
    :root { --paper:#0d0e12; --surface:#181a20; --ink:#f2f3f7; --muted:#8e939e; --line:rgba(255,255,255,.09); }
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  body {
    margin:0; background:var(--paper); color:var(--ink);
    font-family:-apple-system, system-ui, "PingFang SC", sans-serif;
    -webkit-font-smoothing:antialiased;
  }
  .wrap { max-width:560px; margin:0 auto; padding:22px 16px 60px; }
  header h1 { font-size:24px; margin:0 0 4px; letter-spacing:-.01em; }
  header p { margin:0; font-size:12px; color:var(--muted); }
  .tabs { display:flex; gap:6px; margin:14px 0 4px; }
  .tabs a { flex:1; text-align:center; padding:9px 0; border-radius:11px; font-size:14px; text-decoration:none; color:var(--muted); background:var(--surface); }
  .tabs a.on { color:#fff; background:var(--accent); font-weight:600; }
  .search { position:sticky; top:0; z-index:5; padding:12px 0 8px; background:var(--paper); }
  .search input {
    width:100%; height:42px; padding:0 14px; font-size:15px;
    border:0; border-radius:12px; background:var(--surface); color:var(--ink);
    outline:none; box-shadow:0 1px 2px rgba(0,0,0,.04);
  }
  .search input::placeholder { color:var(--muted); }
  .stat { font-size:11px; color:var(--muted); margin:0 2px; height:16px; }
  .day { margin-top:16px; }
  .day h2 { display:flex; align-items:baseline; gap:8px; font-size:13px; margin:0 0 8px; color:var(--muted); font-weight:600; }
  .day h2 em { font-style:normal; font-weight:400; font-size:11px; }
  .item { display:flex; gap:10px; align-items:flex-start; padding:12px 14px; margin-bottom:8px; background:var(--surface); border-radius:14px; text-decoration:none; color:inherit; }
  .item:active { opacity:.7; }
  .tag { flex:0 0 auto; margin-top:1px; font-size:10px; padding:2px 6px; border-radius:6px; color:var(--tone); background:color-mix(in srgb, var(--tone) 12%, transparent); white-space:nowrap; }
  .body { display:flex; flex-direction:column; gap:3px; min-width:0; }
  .title { font-size:14.5px; line-height:1.45; }
  .sum { font-size:12px; line-height:1.5; color:var(--muted); }
  .empty { color:var(--muted); font-size:13px; padding:20px 0; }
  footer { margin-top:32px; font-size:11px; color:var(--muted); line-height:1.7; }
  footer a { color:var(--accent); text-decoration:none; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>西译快讯</h1>
    <p>学校官网、教务处、学生处的公开信息 · 更新于 ${esc(updated)} · 共 ${all.length} 条</p>
  </header>

  <div class="search">
    <input id="q" type="search" placeholder="搜：补考、转专业、奖学金、招聘…" autocomplete="off">
    <p class="stat" id="stat"></p>
  </div>

  <div id="list">
    ${sections || '<p class="empty">今天没有抓到新内容，稍后再试。</p>'}
  </div>

  <p class="empty" id="none" hidden>没有匹配的内容，换个词试试。</p>

  <footer>
    内容来自 <a href="http://www.xafy.edu.cn/" target="_blank" rel="noopener">学校官网</a>、
    <a href="https://jwc.xafy.edu.cn/" target="_blank" rel="noopener">教务处</a>、
    <a href="https://xgb.xafy.edu.cn/" target="_blank" rel="noopener">学生处</a> 的公开页面，
    只做索引，点击看原文。
  </footer>
</div>
<script>
  const input = document.getElementById('q');
  const stat = document.getElementById('stat');
  const none = document.getElementById('none');
  const items = [...document.querySelectorAll('.item')];
  const days = [...document.querySelectorAll('.day')];

  input.addEventListener('input', () => {
    const term = input.value.trim().toLowerCase();
    let shown = 0;
    for (const item of items) {
      const hit = !term || item.dataset.k.includes(term);
      item.hidden = !hit;
      if (hit) shown += 1;
    }
    for (const day of days) {
      const visible = [...day.querySelectorAll('.item')].filter((item) => !item.hidden).length;
      day.hidden = visible === 0;
      const count = day.querySelector('h2 em');
      if (count) count.hidden = Boolean(term);
    }
    none.hidden = shown > 0;
    stat.textContent = term ? \`\${shown} 条匹配\` : '';
  });
</script>
</body>
</html>
`;

fs.writeFileSync(path.join(here, 'index.html'), html);
fs.writeFileSync(path.join(here, 'data.json'), JSON.stringify(all, null, 2));
console.log(`共 ${all.length} 条，已写入 campus-news/index.html`);
