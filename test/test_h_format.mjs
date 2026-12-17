// 导出格式统一测试：AVIF 内容 → 真正转成 JPEG、命名为 .jpeg；视频命名 .mp4
import { chromium } from 'playwright-core';
import path from 'node:path';
import url from 'node:url';
import fs from 'node:fs';
import os from 'node:os';

const DIR = path.dirname(url.fileURLToPath(import.meta.url));
const APP = url.pathToFileURL(path.join(DIR, '..', 'extension', 'app.html')).href;
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'wmc-fmt-'));
const T = 1794738886000;

const ctx = await chromium.launchPersistentContext(PROFILE, {
  channel: 'chrome', headless: true, viewport: { width: 1200, height: 900 },
});
const page = ctx.pages()[0] ?? (await ctx.newPage());

// 真实 AVIF 夹具（64x48，Pillow 生成）
const avifBytes = fs.readFileSync(path.join(DIR, 'fixtures', 'tiny.avif'));

await page.addInitScript(({ T, avifHex }) => {
  window.__written = [];
  const AVIF = avifHex ? new Uint8Array(avifHex.match(/.{1,2}/g).map((h) => parseInt(h, 16))) : null;
  const ITEMS = [
    { seq: 401, userNickname: '张伟', userID: 'u1', time: T, mediaType: 0, largeURL: 'https://cdn/x.avif', videoURL: '', smallURL: 'https://cdn/x.avif?x-oss-process=image/resize,w_300', temporaryPhotoThaw: { isRestricted: false }, isLimitViewByPhotoCount: false },
    { seq: 402, userNickname: '张伟', userID: 'u1', time: T + 60000, mediaType: 1, largeURL: 'https://cdn/v.jpg', videoURL: 'https://cdn/v.mp4', smallURL: '', temporaryPhotoThaw: { isRestricted: false }, isLimitViewByPhotoCount: false },
  ];
  const json = (p) => ({ ok: true, status: 200, json: async () => p });
  window.fetch = async (u2) => {
    const u = String(u2);
    if (u.includes('webapi.5181688.com')) {
      if (u.includes('/web/workgroup/v2/currentuser')) {
        return json({ data: { user_id: 'me', nickname: '我', groups: [{ group_id: 'g', group_name: '示例团队' }] } });
      }
      if (u.includes('/web/workgroup/v3/query/group')) {
        return json({ data: { group_name: '示例团队', is_vip: true, vip_info: { expire_time: Math.floor(Date.now() / 1000) + 86400000 }, user_list: [{ user_id: 'u1', nickname: '张伟', user_status: 1 }] } });
      }
      if (u.includes('/web/department/v2/tree')) return json({ data: { department: [], member: [] } });
      if (u.includes('/v4/workgroup/watermarks')) return json({ data: { payload: [] } });
      if (u.includes('/v5/workgroup/photos')) return json({ status: 0, payload: { total: ITEMS.length, lastPageCond: '', photos: ITEMS } });
      return json({ data: null });
    }
    if (u.includes('/x.avif')) {
      return { ok: true, status: 200, arrayBuffer: async () => AVIF.buffer.slice(0) };
    }
    // 视频：返回带 ftyp 的伪 mp4
    const mp4 = new Uint8Array(2048);
    mp4.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32], 0);
    return { ok: true, status: 200, arrayBuffer: async () => mp4.buffer };
  };
  window.chrome = window.chrome || {};
  window.chrome.tabs = { query: async () => [{ id: 7, url: 'https://www.5181688.com/photo/all', status: 'complete' }], get: async () => ({ id: 7, status: 'complete' }), create: async () => ({ id: 7 }) };
  window.chrome.windows = { create: async () => ({ id: 1 }) };
  window.chrome.scripting = { executeScript: async () => [{ result: {} }] };
  window.chrome.cookies = { getAll: async () => [], remove: async () => ({}) };
  const kv = {};
  window.chrome.storage = { local: { get: async (k) => ({ [k]: kv[k] }), set: async (o) => Object.assign(kv, o) } };
  const mkDir = () => ({
    getDirectoryHandle: async () => mkDir(),
    getFileHandle: async (name) => ({
      createWritable: async () => ({
        write: async (buf) => {
          const u8 = new Uint8Array(buf);
          window.__written.push({ name, head: Array.from(u8.slice(0, 4)), size: u8.length, isJpeg: u8[0] === 0xff && u8[1] === 0xd8 });
        },
        close: async () => {},
      }),
    }),
  });
  window.showDirectoryPicker = async () => ({ ...mkDir(), name: 'OUT', requestPermission: async () => 'granted' });
}, { T, avifHex: avifBytes.toString('hex') });

const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(APP);
await page.waitForTimeout(1500);
await page.click('#btnQuery');
await page.waitForTimeout(1200);
await page.check('#chkAll');
await page.waitForTimeout(200);
await page.click('#btnDownload');
await page.waitForTimeout(300);
await page.click('#dlGo');
await page.waitForTimeout(2000);

const written = await page.evaluate(() => window.__written);
console.log(JSON.stringify(written, null, 1));
console.log('--- log ---\n' + (await page.textContent('#log')).split('\n').slice(-8).join('\n'));
const img = written.find((w) => /\.jpeg$/.test(w.name));
const vid = written.find((w) => /\.mp4$/.test(w.name));
const ok = !!img && img.isJpeg && !!vid && errors.length === 0;
console.log('图片转成 JPEG 且命名 .jpeg:', img && img.isJpeg && /\.jpeg$/.test(img.name) ? '✓' : '✗');
console.log('视频命名 .mp4:', !!vid ? '✓' : '✗');
console.log('js 报错:', errors.length === 0 ? '✓' : errors.join(' | '));
await ctx.close();
fs.rmSync(PROFILE, { recursive: true, force: true });
process.exit(ok ? 0 : 1);
