import { chromium, type Browser } from 'playwright';
import { allowed, allowedImage, check, checkImage } from '../../../lib/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let busy = false;
const escape = (s: string) => s.replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch] || ch));
const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; img-src 'self' https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-same-origin"
};

type Extracted = {
  images: string[];
  next: string | null;
};
const wrap = (body: string) => '<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>*{box-sizing:border-box}html,body{margin:0;padding:0;background:#111;color:#eee}main{width:100%;max-width:1100px;margin:0 auto}main img{display:block;width:100%;height:auto;margin:0;padding:0}nav{display:flex;justify-content:center;padding:28px 12px 40px}nav a{display:inline-block;background:#126c58;color:#fff;text-decoration:none;border-radius:10px;padding:15px 34px;font:600 17px system-ui}.hint{font:16px system-ui;text-align:center;padding:24px}</style></head><body>'+body+'</body></html>';

export async function GET(req: Request) {
  if (busy) return new Response('Đang xử lý, thử lại sau.',{status:429,headers});
  busy = true;
  let browser: Browser | undefined;
  try {
    let target:URL;
    try { target = await check(new URL(req.url).searchParams.get('url') || ''); }
    catch { return new Response('URL không hợp lệ hoặc chưa được phép.',{status:400,headers}); }
    browser = await chromium.launch({headless:true});
    const context = await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
    const page = await context.newPage();
    // Do not run a third-party ad filter during image discovery: it may block
    // the very chapter CDN/scripts we need. Only vetted image URLs are
    // returned to the reader, so source ads are never rendered.
    await context.route('**/*', async route => {
      try {
        // Do not fetch arbitrary third-party hosts in the server-side browser.
        const request = route.request();
        if (request.resourceType() === 'image') {
          await checkImage(request.url());
        } else {
          await check(request.url());
        }
        await route.fallback();
      } catch { await route.abort(); }
    });
    context.on('page', p => { if (p !== page) void p.close().catch(() => {}); });
    await page.goto(target.href,{waitUntil:'domcontentloaded',timeout:25000});
    // Lazy images may be inserted only when their containing page enters the viewport.
    await page.evaluate(async () => {
      const nodes = document.querySelectorAll('.page-chapter, .chapter_content img, .chapter-content img');
      for (const node of Array.from(nodes).slice(0, 120)) {
        node.scrollIntoView({ block: 'center' });
        await new Promise<void>(resolve => setTimeout(resolve, 35));
      }
      window.scrollTo(0, 0);
    }).catch(() => {});
    await page.waitForTimeout(1200);
    const base = await check(page.url());

    const extracted: Extracted = await page.evaluate(() => {
      const selectors = [
        '.chapter_content .page-chapter',
        '.chapter_content', '.chapter-content', '#chapter-content',
        '.reading-detail .page-chapter', '.reading-detail',
        '.reading-content', '.chapter-images', '.list-image',
        '.page-chapter', '#chapter_content'
      ];
      const roots = selectors.map(selector => document.querySelector(selector)).filter((e): e is Element => Boolean(e));
      // A chapter usually has MANY sibling .page-chapter elements. Never pick just the first.
      const chapterPages = [...document.querySelectorAll('.page-chapter')];
      const container = roots
        .filter(el => el.querySelectorAll('img, source, [data-src], [data-original]').length > 0)
        .sort((x, y) => y.querySelectorAll('img, source, [data-src], [data-original]').length -
          x.querySelectorAll('img, source, [data-src], [data-original]').length)[0];
      const candidates = chapterPages.length > 1
        ? chapterPages.flatMap(el => [...el.querySelectorAll('img, source, [data-src], [data-original]')])
        : container
          ? [...container.querySelectorAll('img, source, [data-src], [data-original]')]
          : [...document.querySelectorAll('.page-chapter img, .chapter_content img, .chapter-content img')];
      const imgs: string[] = [];
      const push = (candidate: string | null | undefined) => {
        if (!candidate) return;
        const value = candidate.trim();
        if (!value || /^(data:|blob:|javascript:)/i.test(value)) return;
        if (!imgs.includes(value)) imgs.push(value);
      };
      for (const el of candidates) {
        const attrs = ['data-original', 'data-src', 'data-lazy-src', 'data-url', 'data-image', 'data-echo', 'data-cfsrc', 'srcset', 'src'];
        for (const key of attrs) {
          const value = el.getAttribute(key)?.trim();
          if (!value) continue;
          push(key === 'srcset' ? value.split(',')[0].trim().split(/\s+/)[0] : value);
          break;
        }
      }
      // Some chapter pages render image URLs inside JSON or inline scripts.
      // Only use CDN-like chapter image URLs; never scrape generic advertisement images.
      if (!imgs.length) {
        const source = document.documentElement.outerHTML.replace(/\\\//g, '/').replace(/&amp;/g, '&');
        const urlPattern = /https?:\/\/[^\s"'<>\\]+\/(?:\d+\/){2}\d+\.(?:jpe?g|png|webp)(?:\?[^\s"'<>\\]*)?/gi;
        for (const match of source.matchAll(urlPattern)) push(match[0]);
      }
      if (!imgs.length) {
        for (const img of document.querySelectorAll('img')) {
          const raw = img.getAttribute('data-original') || img.getAttribute('data-src') || img.getAttribute('src');
          if (raw && /\/\d+\/\d+\/\d+\.(jpg|jpeg|png|webp)/i.test(raw)) push(raw);
        }
      }
      const anchors = Array.from(document.querySelectorAll('a[href]'));
      const links = anchors.map(el=>({text:(el.textContent||'').trim().replace(/\s+/g,' ').slice(0,110),url:el.getAttribute('href')||''}))
        .filter(x=>x.text && x.url);
      const find = (pattern:RegExp) => links.find(x=>pattern.test(x.text));
      return {
        images: imgs,
        next: find(/chap\s*sau|chapter\s*sau|next|chương\s*tiếp/i)?.url || null
      };
    });

    const imgUrl = (raw: string) => {
      try {
        const u = allowedImage(new URL(raw, base).href);
        return '/api/image?url=' + encodeURIComponent(u.href) +
          '&chapter=' + encodeURIComponent(base.href);
      } catch { return null; }
    };
    const chapterUrl = (raw:string|null) => {
      if(!raw)return null;
      try {return '/api/reader?url='+encodeURIComponent(allowed(new URL(raw,base).href).href);}
      catch {return null;}
    };
    const images = extracted.images.map(imgUrl).filter((x):x is string => !!x);
    // Fallback for TruyenQQ-style chapter URLs: -chap-122 -> -chap-123.
    // Prefer the numeric URL pattern for a predictable next button even when the
    // original site's script-based navigation was removed by the sanitizer.
    const chapterMatch = /^(.*-chap-)(\d+)(\/?)$/i.exec(base.pathname);
    const nextByNumber = chapterMatch
      ? (() => {
          const nextUrl = new URL(base.href);
          nextUrl.pathname = chapterMatch[1] + String(Number(chapterMatch[2]) + 1) + chapterMatch[3];
          return chapterUrl(nextUrl.href);
        })()
      : null;
    const next = nextByNumber || chapterUrl(extracted.next);
    const content = images.length
      ? '<main>' + images.map((src, i) =>
          '<img src="' + escape(src) + '" loading="' + (i < 2 ? 'eager' : 'lazy') +
          '" referrerpolicy="origin" alt="Trang ' + (i + 1) + '">'
        ).join('') + '</main>' +
        (next ? '<nav><a href="' + escape(next) + '">Chapter tiếp →</a></nav>' : '')
      : '<p class="hint">Không tìm thấy ảnh truyện trong chapter này.</p>';
    return new Response(wrap(content),{headers});
  } catch(error) {
    console.error(error);
    return new Response('Không thể mở trang truyện. Kiểm tra domain và log server.',{status:502,headers});
  } finally {
    try { await browser?.close(); } finally { busy=false; }
  }
}
