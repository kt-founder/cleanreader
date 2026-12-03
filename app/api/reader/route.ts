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
    const imageRequests = new Set<string>();
    let blockedRequests = 0;
    page.on('request', request => {
      if (request.resourceType() === 'image') imageRequests.add(request.url());
    });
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
      } catch { blockedRequests++; await route.abort(); }
    });
    context.on('page', p => { if (p !== page) void p.close().catch(() => {}); });
    const pageResponse = await page.goto(target.href,{waitUntil:'domcontentloaded',timeout:25000});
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
    const pageStatus = pageResponse?.status() || 0;
    const protection = await page.evaluate(() => {
      const title = document.title.toLowerCase();
      const body = (document.body?.innerText || '').slice(0, 1500).toLowerCase();
      const challenge = Boolean(document.querySelector(
        'form#challenge-form, #cf-challenge-running, .cf-challenge, #turnstile-wrapper'
      ));
      return challenge || /just a moment|attention required|verify you are human|checking your browser/.test(title + ' ' + body);
    }).catch(() => false);
    if (pageStatus === 401 || pageStatus === 403 || pageStatus === 429 || protection) {
      console.warn('Upstream chapter blocked', { host: target.hostname, status: pageStatus, protection });
      return new Response(wrap('<p class="hint">Trang nguồn từ chối tải chapter (HTTP ' +
        pageStatus + (protection ? ', có trang kiểm tra truy cập' : '') +
        '). Đây không phải lỗi tìm ảnh. Vui lòng kiểm tra truy cập từ VPS và quyền truy cập trang nguồn.</p>'), {
        status: 502, headers
      });
    }
    if (pageStatus >= 400) {
      console.warn('Upstream chapter failed', { host: target.hostname, status: pageStatus });
      return new Response(wrap('<p class="hint">Trang nguồn trả HTTP ' + pageStatus +
        '. Không thể lấy ảnh của chapter này.</p>'), {status:502, headers});
    }
    const base = await check(page.url());

    const extracted = await page.evaluate(() => {
      const areas = [
        '.chapter_content', '.chapter-content', '#chapter-content', '#chapter_content',
        '.reading-detail', '.reading-content', '.chapter-images', '.list-image',
        '.page-chapter', '.chapter-image', '.chapter-img'
      ];
      const nodes = Array.from(document.querySelectorAll(
        '.page-chapter img, .chapter_content img, .chapter-content img, ' +
        '.reading-detail img, .reading-content img, .chapter-images img, ' +
        '.list-image img, .page-chapter [data-src], .page-chapter [data-original]'
      ));
      if (!nodes.length) {
        for (const el of document.querySelectorAll(areas.join(','))) {
          nodes.push(...Array.from(el.querySelectorAll('img, source, [data-src], [data-original]')));
        }
      }
      const urls: string[] = [];
      const push = (s: string | null | undefined) => {
        if (!s) return;
        const value = s.trim().replace(/&amp;/g, '&');
        if (!value || /^(data:|blob:|javascript:|#)/i.test(value)) return;
        if (!urls.includes(value)) urls.push(value);
      };
      for (const el of nodes) {
        const fields = [
          'data-original', 'data-src', 'data-lazy-src', 'data-image',
          'data-url', 'data-echo', 'data-cfsrc', 'data-srcset', 'srcset', 'src'
        ];
        let selected = '';
        for (const field of fields) {
          const value = el.getAttribute(field)?.trim() || '';
          if (!value || /^(data:|blob:|javascript:)/i.test(value)) continue;
          selected = field.includes('srcset') ? value.split(',')[0].trim().split(/\s+/)[0] : value;
          break;
        }
        push(selected);
      }
      // Sites sometimes store chapter pages in JSON in inline scripts.
      const documentSource = document.documentElement.outerHTML
        .replace(/\\\//g, '/')
        .replace(/&amp;/g, '&');
      const pattern = /https?:\/\/[^\s"'<>\\]+\/(?:\d+\/){2}\d+\.(?:jpe?g|png|webp)(?:\?[^\s"'<>\\]*)?/gi;
      for (const m of documentSource.matchAll(pattern)) push(m[0]);

      const chapterLinks = Array.from(document.querySelectorAll('a[href]'))
        .map(a => ({ title: (a.textContent || '').trim(), href: a.getAttribute('href') || '' }));
      const nextLink = chapterLinks.find(x => /chap\s*sau|chapter\s*sau|next|chương\s*tiếp/i.test(x.title));
      return {
        images: urls,
        next: nextLink?.href || null,
        totalImagesOnPage: document.images.length,
        chapterPageNodes: document.querySelectorAll('.page-chapter').length,
        title: document.title
      };
    });
    // Network requests reveal chapter images even when the site has rewritten the DOM.
    for (const imageUrl of imageRequests) {
      try {
        const u = allowedImage(imageUrl);
        if (/\/\d+\/\d+\/\d+\.(?:jpe?g|png|webp)$/i.test(u.pathname) &&
            !extracted.images.includes(u.href)) extracted.images.push(u.href);
      } catch {}
    }
    console.info('chapter image extraction', {
      host: base.hostname,
      chapterImageCandidates: extracted.images.length,
      domImageCount: extracted.totalImagesOnPage,
      chapterNodes: extracted.chapterPageNodes,
      interceptedImageRequests: imageRequests.size,
      blockedRequests,
      pageStatus: pageResponse?.status() || 0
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
      : '<p class="hint">Không tìm thấy ảnh truyện trong chapter này. ' +
        'DOM images: ' + extracted.totalImagesOnPage + ', chapter nodes: ' +
        extracted.chapterPageNodes + ', blocked: ' + blockedRequests + ', status: ' +
        (pageResponse?.status() || 0) + '.</p>' +
        (next ? '<nav><a href="' + escape(next) + '">Chapter tiếp →</a></nav>' : '');
    return new Response(wrap(content),{headers});
  } catch(error) {
    console.error(error);
    return new Response('Không thể mở trang truyện. Kiểm tra domain và log server.',{status:502,headers});
  } finally {
    try { await browser?.close(); } finally { busy=false; }
  }
}
