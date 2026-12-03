import { lookup } from 'node:dns/promises';
import ipaddr from 'ipaddr.js';

const siteHosts = (process.env.ALLOWED_HOSTS || 'truyenqqko.com')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const imageHosts = (process.env.IMAGE_HOSTS || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

function validateUrl(raw: string): URL {
  const u = new URL(raw);
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !u.hostname) {
    throw new Error('Chỉ chấp nhận HTTPS chuẩn');
  }
  return u;
}

export function allowed(raw: string): URL {
  const u = validateUrl(raw);
  if (!siteHosts.includes(u.hostname.toLowerCase())) {
    throw new Error('Tên miền truyện chưa được cho phép');
  }
  return u;
}

export function allowedImage(raw: string): URL {
  const u = validateUrl(raw);
  const host = u.hostname.toLowerCase();
  if (!siteHosts.includes(host) &&
      !imageHosts.includes(host) &&
      !/^i[0-9]{1,4}\.truyenvua\.com$/.test(host)) {
    throw new Error('CDN ảnh không nằm trong allowlist');
  }
  return u;
}

async function verifyPublic(u: URL): Promise<URL> {
  const answers = await lookup(u.hostname, { all: true });
  if (!answers.length || answers.some(a => ipaddr.process(a.address).range() !== 'unicast')) {
    throw new Error('IP không công khai');
  }
  return u;
}

export async function check(raw: string): Promise<URL> {
  return verifyPublic(allowed(raw));
}

export async function checkImage(raw: string): Promise<URL> {
  return verifyPublic(allowedImage(raw));
}
