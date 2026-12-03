import { chromium, type Browser } from 'playwright';
import { allowed, check } from '../../../lib/security';
import { blocker } from '../../../lib/blocker';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let busy = false;
const escape = (s: string) => s.replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch] || ch));
const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; img-src https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-same-origin"
};

type Extracted = {
  title: string;
  images: string[];
  prev: string | null;
  next: string | null;
  links: {text:string; url:string}[];
};
const wrap = (body: string) => '<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{max-width:1000px;margin:0 auto;padding:12px;background:#131719;color:#eee;font:16px system-ui}h1{font-size:1.4rem}a{color:#83d4bf}nav{display:flex;justify-content:center;gap:18px;margin:18px 0}main img{display:block;width:auto;max-width:100%;height:auto;margin:0 auto}figure{margin:0;text-align:center}figcaption{font-size:12px;padding:4px;color:#aaa}.hint{padding:15px;background:#273037;border-radius:8px}li{margin:8px 0}</style></head><body>'+body+'</body></html>';

export async function GET(req: Request) {
  if (busy) return new Response('Đang xử lý, thử lại sau.',{status:429,headers});
  busy = true;
  let browser: Browser | undefined;
  try {
    let target:URL;
    try { target = await check(new URL(req.url).searchParams.get('url') || ''); }
    catch { return new Response('URL không hợp lệ hoặc chưa được phép.',{status:400,headers}); }
    const filter = await blocker();
    browser = await chromium.launch({headless:true});
    const context = await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
    const page = await context.newPage();
    await filter.enableBlockingInPage(page);
    await context.route('**/*', async route => {
      try {
        // Do not fetch arbitrary third-party hosts in the server-side browser.
        await check(route.request().url());
        await route.fallback();
      } catch { await route.abort(); }
    });
    context.on('page', p => { if (p !== page) void p.close().catch(() => {}); });
    await page.goto(target.href,{waitUntil:'domcontentloaded',timeout:25000});
    await page.waitForTimeout(1500);
    const base = await check(page.url());

    const extracted: Extracted = await page.evaluate(() => {
      const selectors = [
        '.chapter_content .page-chapter',
        '.chapter_content', '.chapter-content', '#chapter-content',
        '.reading-detail .page-chapter', '.reading-detail',
        '.reading-content', '.chapter-images', '.list-image',
        '.page-chapter', '#chapter_content'
      ];
      const roots = selectors.map(s => document.querySelector(s)).filter((e):e is Element => !!e);
      // Prefer the most specific known image chapter container.
      const root = roots.find(e=>e.querySelectorAll('img, [data-original], [data-src]').length>0);
      const candidates = root ? [...root.querySelectorAll('img, source, [data-original], [data-src]')] :
        [...document.querySelectorAll('.page-chapter img, .chapter_content img, .chapter-content img')];
      const imgs: string[] = [];
      for (const el of candidates) {
        const attrs = ['data-original','data-src','data-lazy-src','data-url','data-image','data-echo','data-cfsrc','srcset','src'];
        let url = '';
        for (const key of attrs) {
          const value = el.getAttribute(key)?.trim();
          if (!value || value.startsWith('data:') || value.startsWith('blob:')) continue;
          const first = key === 'srcset' ? value.split(',')[0].trim().split(/\\s+/)[0] : value;
          if (first && !first.startsWith('javascript:')) { url = first; break; }
        }
        if (url && !imgs.includes(url)) imgs.push(url);
      }
      const anchors = Array.from(document.querySelectorAll('a[href]'));
      const links = anchors.map(el=>({text:(el.textContent||'').trim().replace(/\\s+/g,' ').slice(0,110),url:el.getAttribute('href')||''}))
        .filter(x=>x.text && x.url);
      const find = (pattern:RegExp) => links.find(x=>pattern.test(x.text));
      return {
        title: document.querySelector('h1')?.textContent?.trim() || document.title,
        images:imgs,
        prev:find(/chap\\s*trước|chapter\\s*trước|previous/i)?.url || null,
        next:find(/chap\\s*sau|chapter\\s*sau|next/i)?.url || null,
        links:links.filter(x=>/chapter|chương|chap\\s*\\d+/i.test(x.text)).slice(0,100)
      };
    });

    // Images are referenced directly from the reader browser (no server-side image proxy).
    // The URL whitelist still applies to all browser-side server requests.
    const imgUrl = (raw:string) => {
      try {
        const u = new URL(raw,base);
        return u.protocol==='https:' && !u.username && !u.password && !u.port ? u.href : null;
      } catch { return null; }
    };
    const chapterUrl = (raw:string|null) => {
      if(!raw)return null;
      try {return '/api/reader?url='+encodeURIComponent(allowed(new URL(raw,base).href).href);}
      catch {return null;}
    };
    const images = extracted.images.map(imgUrl).filter((x):x is string => !!x);
    const navigation = () => '<nav>' +
      (chapterUrl(extracted.prev)?'<a href="'+escape(chapterUrl(extracted.prev)! )+'">← Chap trước</a>':'') +
      (chapterUrl(extracted.next)?'<a href="'+escape(chapterUrl(extracted.next)! )+'">Chap sau →</a>':'')+'</nav>';
    const list = extracted.links.map(x => {
      const href=chapterUrl(x.url);
      return href?'<li><a href="'+escape(href)+'">'+escape(x.text)+'</a></li>':'';
    }).join('');
    const title='<h1>'+escape(extracted.title)+'</h1>';
    const content = images.length ?
      title+navigation()+'<main>'+images.map((src,i)=>'<figure><img src="'+escape(src)+'" loading="'+(i<2?'eager':'lazy')+'" referrerpolicy="origin" alt="Trang '+(i+1)+'"><figcaption>Trang '+(i+1)+' / '+images.length+'</figcaption></figure>').join('')+'</main>'+navigation():
      title+'<p class="hint">Chưa tìm được ảnh của chapter. Hãy mở URL chapter cụ thể; nếu ảnh được tải từ API động hoặc CDN yêu cầu Referer đặc biệt, cần bổ sung provider cho website này.</p>'+(list?'<ul>'+list+'</ul>':'');
    return new Response(wrap(content),{headers});
  } catch(error) {
    console.error(error);
    return new Response('Không thể mở trang truyện. Kiểm tra domain và log server.',{status:502,headers});
  } finally {
    try { await browser?.close(); } finally { busy=false; }
  }
}
