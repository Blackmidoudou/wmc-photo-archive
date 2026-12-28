// 一个账号多个团队：切换团队、按团队隔离配置、记住上次团队
import { chromium } from 'playwright-core';
import path from 'node:path';
import url from 'node:url';
import fs from 'node:fs';
import os from 'node:os';

const DIR = path.dirname(url.fileURLToPath(import.meta.url));
const APP = url.pathToFileURL(path.join(DIR, '..', 'extension', 'app.html')).href;
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'wmc-team-'));

const ctx = await chromium.launchPersistentContext(PROFILE, {
  channel: 'chrome', headless: true, viewport: { width: 1200, height: 900 },
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.route('**://*.5181688.com/**', (r) => r.abort());

await page.addInitScript(() => {
  window.__queries = [];
  const TEAMS = {
    gA: { group_id: 'gA', group_name: '甲团队', is_vip: true },
    gB: { group_id: 'gB', group_name: '乙团队', is_vip: true },
  };
  const mk = (name, value) => ({
    name, value, domain: 'webapi.5181688.com', hostOnly: true, path: '/',
    secure: true, httpOnly: true, sameSite: 'no_restriction', session: false,
    expirationDate: Math.floor(Date.now() / 1000) + 3600,
  });
  const jar = [mk('login', 'me')];
  const json = (p) => ({ ok: true, status: 200, json: async () => p });
  window.fetch = async (u2, opts) => {
    const u = String(u2);
    const body = opts && opts.body ? JSON.parse(opts.body) : {};
    if (u.includes('webapi.5181688.com')) {
      if (u.includes('/web/workgroup/v2/currentuser')) {
        return json({ data: { user_id: 'uA', nickname: '甲同事', groups: [TEAMS.gA, TEAMS.gB] } });
      }
      if (u.includes('/web/workgroup/v3/query/group')) {
        const g = TEAMS[body.group_id] || TEAMS.gA;
        return json({ data: { group_name: g.group_name, is_vip: true, vip_info: { expire_time: Math.floor(Date.now() / 1000) + 86400 * 30 }, user_list: [{ user_id: 'u1', nickname: '张伟', user_status: 1 }] } });
      }
      if (u.includes('/web/department/v2/tree')) return json({ data: { department: [], member: [] } });
      if (u.includes('/v4/workgroup/watermarks')) return json({ data: { payload: [] } });
      if (u.includes('/v5/workgroup/photos')) {
        window.__queries.push(body.groupID);
        const n = body.groupID === 'gB' ? 2 : 1;
        return json({ status: 0, payload: { total: n, lastPageCond: '', photos: [] } });
      }
      return json({ data: null });
    }
    return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(2048).buffer };
  };
  window.chrome = window.chrome || {};
  window.chrome.cookies = {
    getAll: async () => jar.map((c) => ({ ...c })),
    remove: async ({ url, name }) => ({ url, name }),
    set: async () => ({}),
  };
  window.chrome.tabs = { query: async () => [{ id: 7, url: 'https://www.5181688.com/photo/all', status: 'complete' }], get: async () => ({ id: 7, status: 'complete' }), create: async () => ({ id: 7 }) };
  window.chrome.windows = { create: async () => ({ id: 1 }) };
  window.chrome.scripting = { executeScript: async () => [{ result: {} }] };
  const kv = JSON.parse(new URLSearchParams(location.search).get('seed') || '{}');
  window.chrome.storage = { local: { get: async (k) => ({ [k]: kv[k] }), set: async (o) => Object.assign(kv, o), _dump: () => JSON.parse(JSON.stringify(kv)) } };
  window.showDirectoryPicker = async () => ({ name: 'OUT', requestPermission: async () => 'granted', getDirectoryHandle: async () => ({}), getFileHandle: async () => ({ createWritable: async () => ({ write: async () => {}, close: async () => {} }) }) });
});

const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('dialog', (d) => d.accept());
await page.goto(APP);
await page.waitForTimeout(1500);

const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? '  → ' + extra : ''}`);
};

check('读到一个账号的两个团队，默认显示第一个', (await page.textContent('#groupName')).includes('甲团队'), await page.textContent('#groupName'));
check('多团队时显示「切换团队」按钮', await page.isVisible('#teamBtn'));

// 甲团队建一个自己的分组
await page.click('#groupBtn');
await page.waitForTimeout(400);
await page.fill('#gName', '甲团队专用组');
await page.click('#gAdd');
await page.waitForTimeout(200);
await page.click('#gSave');
await page.waitForTimeout(500);

// 打开切换团队弹窗
await page.click('#teamBtn');
await page.waitForTimeout(400);
check('切换团队弹窗打开并列两个团队', (await page.isVisible('#teamDlg')) && (await page.textContent('#teamList')).includes('乙团队'), (await page.textContent('#teamList')).replace(/\s+/g, ' ').slice(0, 80));
await page.click('[data-switch-team="gB"]');
await page.waitForTimeout(2200);
check('切换到乙团队成功', (await page.textContent('#groupName')).includes('乙团队'), await page.textContent('#groupName'));
let dump = await page.evaluate(() => window.chrome.storage.local._dump());
check('账号库记录当前选中的团队为乙团队', dump['wmc-accounts-v1']?.accounts?.uA?.groupId === 'gB', dump['wmc-accounts-v1']?.accounts?.uA?.groupId);
check('乙团队没有继承甲团队的分组', !JSON.stringify(dump['wmc-groups-v1']?.['uA::gB'] || {}).includes('甲团队专用组'));
check('切换团队后重新用乙团队查询', (await page.evaluate(() => window.__queries)).includes('gB'), JSON.stringify(await page.evaluate(() => window.__queries)));

// 切回甲团队
await page.click('#teamBtn');
await page.waitForTimeout(400);
await page.click('[data-switch-team="gA"]');
await page.waitForTimeout(2200);
check('切回甲团队成功', (await page.textContent('#groupName')).includes('甲团队'), await page.textContent('#groupName'));
await page.click('#groupBtn');
await page.waitForTimeout(400);
const gnames = await page.$$eval('#gList input.gname', (els) => els.map((e) => e.value));
check('切回甲团队后分组恢复', gnames.includes('甲团队专用组'), gnames.join(','));
await page.click('#groupDlg [data-close]');
await page.waitForTimeout(200);

// 切到乙团队后重开页面：优先恢复上次选的乙团队
await page.click('#teamBtn');
await page.waitForTimeout(400);
await page.click('[data-switch-team="gB"]');
await page.waitForTimeout(2200);
dump = await page.evaluate(() => window.chrome.storage.local._dump());
await page.goto(APP + '?seed=' + encodeURIComponent(JSON.stringify(dump)));
await page.waitForTimeout(2200);
check('重新打开后记住上次选的乙团队', (await page.textContent('#groupName')).includes('乙团队'), await page.textContent('#groupName'));

check('无 JS 运行时报错', errors.length === 0, errors.join(' | '));

await ctx.close();
fs.rmSync(PROFILE, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
process.exit(failed.length ? 1 : 0);
