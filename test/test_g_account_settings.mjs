// 多账号测试：保存多个账号的登录态（cookie 库），随时切换；各账号配置互相独立
import { chromium } from 'playwright-core';
import path from 'node:path';
import url from 'node:url';
import fs from 'node:fs';
import os from 'node:os';

const DIR = path.dirname(url.fileURLToPath(import.meta.url));
const APP = url.pathToFileURL(path.join(DIR, '..', 'extension', 'app.html')).href;
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'wmc-multi-'));

const ctx = await chromium.launchPersistentContext(PROFILE, {
  channel: 'chrome', headless: true, viewport: { width: 1200, height: 900 },
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.route('**://*.5181688.com/**', (r) => r.abort());

await page.addInitScript(() => {
  window.__picked = 0;
  const ACCOUNTS = {
    A: { user_id: 'uA', nickname: '甲同事', group: 'gA', gname: 'A 团队' },
    B: { user_id: 'uB', nickname: '乙同事', group: 'gB', gname: 'B 团队' },
  };
  const mkLogin = (v) => ({
    name: 'login', value: v, domain: 'webapi.5181688.com', hostOnly: true, path: '/',
    secure: true, httpOnly: true, sameSite: 'no_restriction', session: false,
    expirationDate: Math.floor(Date.now() / 1000) + 3600,
  });
  let jar = [mkLogin('A')];
  const currentAccount = () => {
    const lc = jar.find((c) => c.name === 'login');
    return lc ? ACCOUNTS[lc.value] : null;
  };
  window.__jar = () => jar.map((c) => ({ name: c.name, value: c.value, domain: c.domain }));
  window.__loginAs = (v) => {
    jar = jar.filter((c) => c.name !== 'login');
    jar.push(mkLogin(v));
  };

  const json = (p) => ({ ok: true, status: 200, json: async () => p });
  window.fetch = async (u2) => {
    const u = String(u2);
    if (u.includes('webapi.5181688.com')) {
      const a = currentAccount();
      if (u.includes('/web/workgroup/v2/currentuser')) {
        if (!a) return json({ data: { user_id: '', groups: [] } });
        return json({ data: { user_id: a.user_id, nickname: a.nickname, groups: [{ group_id: a.group, group_name: a.gname }] } });
      }
      if (u.includes('/web/workgroup/v3/query/group')) {
        return json({ data: { group_name: (a && a.gname) || '', is_vip: true, vip_info: { expire_time: Math.floor(Date.now() / 1000) + 86400 * 30 }, user_list: [{ user_id: 'u1', nickname: '张伟', user_status: 1 }] } });
      }
      if (u.includes('/web/department/v2/tree')) return json({ data: { department: [], member: [] } });
      if (u.includes('/v4/workgroup/watermarks')) {
        return json({ data: { payload: [{ name: '打卡水印', group_watermark_id: 'G1', watermark_base_id: '21', type: 1 }] } });
      }
      if (u.includes('/v5/workgroup/photos')) return json({ status: 0, payload: { total: 0, lastPageCond: '', photos: [] } });
      return json({ data: null });
    }
    return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(2048).buffer };
  };

  window.chrome = window.chrome || {};
  window.chrome.cookies = {
    getAll: async () => jar.map((c) => ({ ...c })),
    remove: async ({ url, name }) => {
      jar = jar.filter((c) => c.name !== name);
      return { url, name };
    },
    set: async (d) => {
      const host = new URL(d.url).hostname;
      const domain = d.domain || host;
      const hostOnly = !d.domain;
      jar = jar.filter((c) => !(c.name === d.name && String(c.domain).replace(/^\./, '') === String(domain).replace(/^\./, '') && (c.path || '/') === (d.path || '/')));
      jar.push({
        name: d.name, value: d.value, domain, hostOnly, path: d.path || '/',
        secure: !!d.secure, httpOnly: !!d.httpOnly, sameSite: d.sameSite || 'unspecified',
        session: !d.expirationDate, expirationDate: d.expirationDate,
      });
      return { ...d };
    },
  };
  window.chrome.tabs = { query: async () => [{ id: 7, url: 'https://www.5181688.com/photo/all', status: 'complete' }], get: async () => ({ id: 7, status: 'complete' }), create: async () => ({ id: 7 }) };
  window.chrome.windows = { create: async () => ({ id: 1 }) };
  window.chrome.scripting = { executeScript: async () => [{ result: {} }] };
  const kv = {};
  window.chrome.storage = {
    local: {
      get: async (k) => ({ [k]: kv[k] }),
      set: async (o) => Object.assign(kv, o),
      _dump: () => JSON.parse(JSON.stringify(kv)),
    },
  };
  window.showDirectoryPicker = async () => {
    const mkDir = () => ({
      getDirectoryHandle: async () => mkDir(),
      getFileHandle: async () => ({ createWritable: async () => ({ write: async () => window.__picked++, close: async () => {} }) }),
    });
    return { ...mkDir(), name: 'OUT', requestPermission: async () => 'granted' };
  };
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

check('初始登录账号 A', (await page.textContent('#accountName')).includes('甲同事'), await page.textContent('#accountName'));

// A 建一个自己的分组
await page.click('#groupBtn');
await page.waitForTimeout(400);
await page.fill('#gName', 'A专用组');
await page.click('#gAdd');
await page.waitForTimeout(200);
await page.click('#gSave');
await page.waitForTimeout(500);

let dump = await page.evaluate(() => window.chrome.storage.local._dump());
const vault = dump['wmc-accounts-v1'] || {};
check('账号 A 的登录态已存入账号库', !!(vault.accounts && vault.accounts.uA && vault.accounts.uA.cookies?.length), JSON.stringify(Object.keys((vault.accounts || {}))));
check('A 的分组写入自己的键位（账号::团队）', JSON.stringify(dump['wmc-groups-v1']?.['uA::gA'] || {}).includes('A专用组'));

// 添加账号 B
await page.click('#accountBtn');
await page.waitForTimeout(500);
check('账号管理弹窗打开并列出现有账号', await page.isVisible('#accountDlg') && (await page.textContent('#acctList')).includes('甲同事'));
await page.click('#acctAdd');
await page.waitForTimeout(600);
check('添加账号会打开登录窗', await page.isVisible('#loginDlg'));
// 模拟在 iframe 里登录了 B
await page.evaluate(() => window.__loginAs('B'));
await page.waitForTimeout(4500);
check('登录后切换到新账号 B', (await page.textContent('#accountName')).includes('乙同事'), await page.textContent('#accountName'));
dump = await page.evaluate(() => window.chrome.storage.local._dump());
const accs = dump['wmc-accounts-v1']?.accounts || {};
check('账号库里同时有 A 和 B', !!(accs.uA && accs.uB), JSON.stringify(Object.keys(accs)));
check('账号 B 没有继承 A 的分组', !JSON.stringify(dump['wmc-groups-v1']?.['uB::gB'] || {}).includes('A专用组'));
check('账号库记录了当前账号 B', dump['wmc-accounts-v1']?.activeId === 'uB', dump['wmc-accounts-v1']?.activeId);

// 切回账号 A
await page.click('#accountBtn');
await page.waitForTimeout(500);
const listText = await page.textContent('#acctList');
check('账号管理弹窗列出 A 和 B', listText.includes('甲同事') && listText.includes('乙同事'));
await page.click('[data-switch-account="uA"]');
await page.waitForTimeout(3000);
check('切换回账号 A 成功', (await page.textContent('#accountName')).includes('甲同事'), await page.textContent('#accountName'));
check('切换后浏览器 cookie 恢复为 A', (await page.evaluate(() => window.__jar().find((c) => c.name === 'login')?.value)) === 'A');
await page.click('#groupBtn');
await page.waitForTimeout(400);
const gnames = await page.$$eval('#gList input.gname', (els) => els.map((e) => e.value));
check('切回 A 后分组恢复', gnames.includes('A专用组'), gnames.join(','));
await page.click('#groupDlg [data-close]');
await page.waitForTimeout(200);

// 再切到 B（确认可以来回切）
await page.click('#accountBtn');
await page.waitForTimeout(500);
await page.click('[data-switch-account="uB"]');
await page.waitForTimeout(3000);
check('再次切换到账号 B 成功', (await page.textContent('#accountName')).includes('乙同事'), await page.textContent('#accountName'));

check('无 JS 运行时报错', errors.length === 0, errors.join(' | '));

await ctx.close();
fs.rmSync(PROFILE, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
process.exit(failed.length ? 1 : 0);
