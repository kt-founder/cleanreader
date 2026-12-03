import { allowed, check, checkImage } from '../../../lib/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const maxBytes = 15 * 1024 * 1024;
const errorHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export async function GET(req: Request) {
  let url: URL;
  let chapter: URL;
  try {
    const params = new URL(req.url).searchParams;
    url = await checkImage(params.get('url') || '');
    chapter = await check(params.get('chapter') || '');
  } catch {
    return new Response('Ảnh hoặc chapter không được phép', { status: 400, headers: errorHeaders });
  }

  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 15000);
  try {
    const upstream = await fetch(url.href, {
      redirect: 'manual',
      signal: abort.signal,
      headers: {
        'Accept': 'image/avif,image/webp,image/apng,image/jpeg,image/png,image/gif,image/*;q=0.8',
        'Referer': chapter.href,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      }
    });
    if (!upstream.ok || !upstream.body) {
      console.warn('Image CDN returned error', { host: url.hostname, upstreamStatus: upstream.status });
      await upstream.body?.cancel();
      return new Response('CDN không trả ảnh (HTTP ' + upstream.status + ')', {
        status: 502, headers: {...errorHeaders, 'X-CleanReader-Upstream-Status': String(upstream.status)}
      });
    }
    const type = (upstream.headers.get('content-type') || '').split(';')[0].toLowerCase();
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(type)) {
      await upstream.body.cancel();
      return new Response('Nguồn không trả về ảnh hợp lệ', { status: 502, headers: errorHeaders });
    }
    const declared = Number(upstream.headers.get('content-length') || '0');
    if (declared > maxBytes) {
      await upstream.body.cancel();
      return new Response('Ảnh quá lớn', { status: 413, headers: errorHeaders });
    }
    const reader = upstream.body.getReader();
    let transferred = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const result = await reader.read();
          if (result.done) { controller.close(); clearTimeout(timeout); return; }
          transferred += result.value.byteLength;
          if (transferred > maxBytes) {
            abort.abort();
            controller.error(new Error('Ảnh vượt giới hạn'));
            return;
          }
          controller.enqueue(result.value);
        } catch (e) { controller.error(e); }
      },
      async cancel() { abort.abort(); await reader.cancel().catch(() => {}); }
    });
    return new Response(body, {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'private, max-age=600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox"
      }
    });
  } catch {
    return new Response('Không tải được ảnh từ CDN', { status: 502, headers: errorHeaders });
  } finally {
    // For streamed responses the pull loop clears the timeout when complete.
    if (abort.signal.aborted) clearTimeout(timeout);
  }
}
