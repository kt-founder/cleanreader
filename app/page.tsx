'use client';
import { useState, type FormEvent } from 'react';

const initialUrl = 'https://truyenqqko.com/truyen-tranh/thien-tai-am-nhac-truong-trung-hoc-16678-chap-122';

export default function Home() {
  const [url, setUrl] = useState(initialUrl);
  const [readerUrl, setReaderUrl] = useState('');
  const [isOpen, setIsOpen] = useState(true);

  function openReader(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== 'https:') return;
      setReaderUrl('/api/reader?url=' + encodeURIComponent(parsed.href));
      setIsOpen(false);
    } catch {
      // Native input validation will also reject malformed URLs.
    }
  }

  return (
    <main className="reader-app">
      {readerUrl
        ? <iframe className="reader-frame" title="Đọc truyện" src={readerUrl} sandbox="allow-same-origin" />
        : <div className="reader-placeholder" aria-hidden="true" />}
      <button
        type="button"
        className="open-control"
        onClick={() => setIsOpen(v => !v)}
        aria-label={isOpen ? 'Đóng nhập link' : 'Nhập link truyện'}
        aria-expanded={isOpen}
        title="Nhập link truyện"
      >{isOpen ? '×' : '☰'}</button>

      {isOpen && <div className="overlay" onClick={() => setIsOpen(false)}>
        <form className="url-panel" onClick={e => e.stopPropagation()} onSubmit={openReader}>
          <label htmlFor="story-url">Đường dẫn chapter</label>
          <input
            id="story-url"
            type="url"
            required
            autoFocus
            value={url}
            onChange={e => setUrl(e.target.value)}
            placeholder="https://truyenqqko.com/...-chap-122"
          />
          <button type="submit">Mở truyện</button>
        </form>
      </div>}
    </main>
  );
}
