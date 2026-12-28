// 大日期区间自动拆分测试：超过 30 天的时间段会分成多段查询
import { chromium } from 'playwright-core';
import path from 'node:path';
import url from 'node:url';
import fs from 'node:fs';
import os from 'node:os';

const DIR = path.dirname(url.fileURLToPath(import.meta.url));
const APP = url.pathToFileURL(path.join(DIR, '..', 'extension', 'app.html')).href;
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'wmc-chunk-'));

const ctx = await chromium.launchPersistentContext(PROFILE, { channel: 'chrome', headless: true, viewport: { width: 1200, height: 900 } });
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.route('**://*.5181688.com/**', (r) => r.abort());

await page.addInitScript(() => {
  window.__ranges = [];
  const json = (p) => ({ ok: true, status: 200, json: async () => p });
  window.fetch = async (u2, opts) => {
    const u = String(u2);
    const body = opts && opts.body ? JSON.parse(opts.body) : {};
    if (u.includes('webapi.5181688.com')) {
      if (u.includes('/web/workgroup/v2/currentuser')) {
        return json({ data: { user_id: 'me', nickname: '我', groups: [{ group_id: 'g', group_name: '示例团队' }] } });
      }
      if (u.includes('/web/workgroup/v3/query/group')) {
        return json({ data: { group_name: '示例团队', is_vip: true, vip_info: { expire_time: Math.floor(Date.now() / 1000) + 86400000 }, user_list: [{ user_id: 'u1', nickname: '张伟', user_status: 1 }] } });
      }
      if (u.includes('/web/department/v2/tree')) return json({ data: { department: [], member: [] } });
      if (u.includes('/v4/workgroup/watermarks')) return json({ data: { payload: [] } });
      if (u.includes('/v5/workgroup/photos')) {
        const t = body.filter.times[0];
        window.__ranges.push({ start: t.start.slice(0, 10), end: t.end.slice(0, 10) });
        return json({ status: 0, payload: { total: 0, lastPageCond: '', photos: [] } });
      }
      return json({ data: null });
    }
    return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(2048).buffer };
  };
  window.chrome = window.chrome || {};
  window.chrome.cookies = { getAll: async () => [], remove: async () => ({}), set: async () => ({}) };
  window.chrome.tabs = { query: async () => [{ id: 7, url: 'https://www.5181688.com/photo/all', status: 'complete' }], get: async () => ({ id: 7, status: 'complete' }), create: async () => ({ id: 7 }) };
  window.chrome.windows = { create: async () => ({ id: 1 }) };
  window.chrome.scripting = { executeScript: async () => [{ result: {} }] };
  const kv = {};
  window.chrome.storage = { local: { get: async (k) => ({ [k]: kv[k] }), set: async (o) => Object.assign(kv, o) } };
});

const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(APP);
await page.waitForTimeout(1400);

// 选「过去一年」→ 确定 → 查询（默认当天已自动查询过一次）
await page.click('#dateBtn');
await page.waitForTimeout(300);
await page.click('#quickCol [data-q="1y"]');
await page.waitForTimeout(300);
await page.click('#dateOk');
await page.waitForTimeout(200);
await page.evaluate(() => (window.__ranges = []));
await page.click('#btnQuery');
await page.waitForTimeout(2500);

const ranges = (await page.evaluate(() => window.__ranges)).filter((r) => r.start !== r.end);
const day = (iso) => new Date(iso + 'T00:00:00').getTime();
let ok = ranges.length > 1;
let maxSpan = 0;
for (let i = 0; i < ranges.length; i++) {
  const span = Math.round((day(ranges[i].end) - day(ranges[i].start)) / 86400000) + 1;
  if (span > 30) ok = false;
  maxSpan = Math.max(maxSpan, span);
  if (i > 0 && day(ranges[i].start) !== day(ranges[i - 1].end) + 86400000) ok = false;
}
console.log('拆分段数:', ranges.length, '| 最大天数:', maxSpan, '| 连续:', ok ? '✓' : '✗');
console.log('js 报错:', errors.length === 0 ? '✓' : errors.join(' | '));
await ctx.close();
fs.rmSync(PROFILE, { recursive: true, force: true });
process.exit(ok && errors.length === 0 ? 0 : 1);
