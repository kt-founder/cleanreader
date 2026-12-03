import { chromium, type Browser } from 'playwright';
import sanitizeHtml, { type Transformer } from 'sanitize-html';
import { allowed, check } from '../../../lib/security';
import { blocker } from '../../../lib/blocker';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let busy = false;

const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; img-src https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-same-origin",
};

export async function GET(req: Request) {
  if (busy) {
    return new Response('Đang xử lý, thử lại sau.', { status: 429, headers });
  }

  busy = true;
  let browser: Browser | undefined;

  try {
    let target: URL;
    try {
      target = await check(new URL(req.url).searchParams.get('url') || '');
    } catch {
      return new Response('URL không hợp lệ hoặc chưa được phép.', { status: 400, headers });
    }

    const filter = await blocker();
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
    const page = await context.newPage();
    await filter.enableBlockingInPage(page);

    await context.route('**/*', async route => {
      try {
        await check(route.request().url());
        await route.fallback();
      } catch {
        await route.abort();
      }
    });

    context.on('page', openedPage => {
      if (openedPage !== page) void openedPage.close().catch(() => {});
    });

    await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForTimeout(1200);

    const base = await check(page.url());
    const raw = await page.evaluate(() => {
      const root = document.body.cloneNode(true) as HTMLElement;
      root.querySelectorAll('script,style,iframe,object,embed,form,[class~="ads"],[class~="advertisement"],[id="ads"],[class~="popup-ad"]').forEach(el => el.remove());
      root.querySelectorAll('img').forEach(img => {
        const lazy = img.getAttribute('data-src') || img.getAttribute('data-original');
        if (lazy) img.setAttribute('src', lazy);
      });
      return root.innerHTML;
    });

    const rewriteLink: Transformer = (_tag, attrs) => {
      try {
        const u = allowed(new URL(attrs.href || '', base).href);
        return { tagName: 'a', attribs: { href: '/api/reader?url=' + encodeURIComponent(u.href) } };
      } catch {
        return { tagName: 'span', attribs: {} as Record<string, string> };
      }
    };
    const rewriteImage: Transformer = (_tag, attrs) => {
      try {
        const u = allowed(new URL(attrs.src || '', base).href);
        return { tagName: 'img', attribs: { src: u.href, alt: attrs.alt || '', loading: 'lazy' } };
      } catch {
        return { tagName: 'span', attribs: {} as Record<string, string> };
      }
    };

    const html = sanitizeHtml(raw, {
      allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'figure', 'figcaption', 'section', 'article', 'main', 'nav'],
      allowedAttributes: { a: ['href'], img: ['src', 'alt', 'loading'] },
      allowedSchemes: ['https'],
      allowProtocolRelative: false,
      transformTags: { a: rewriteLink, img: rewriteImage },
    });

    const output = '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{max-width:900px;margin:auto;padding:16px;font:16px system-ui;overflow-wrap:anywhere}img{max-width:100%;height:auto;display:block;margin:auto}a{color:#126c58}li{margin:5px}</style><body>' + html + '</body></html>';
    return new Response(output, { headers });
  } catch (error) {
    console.error(error);
    return new Response('Không thể mở trang. Kiểm tra URL, tên miền được phép và kết nối bộ lọc.', { status: 502, headers });
  } finally {
    try {
      await browser?.close();
    } finally {
      busy = false;
    }
  }
}
