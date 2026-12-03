# CleanReader — Docker Web AdBlock Proxy

Local-only prototype reader using Next.js 15, Node.js 22, Playwright Chromium, Ghostery AdBlocker, EasyList, EasyPrivacy and ABPVN.

## Quick start

Requires Docker Desktop or Docker Engine with Compose.

```bash
git clone https://github.com/kt-founder/cleanreader.git
cd cleanreader
cp .env.example .env
docker compose up -d --build --wait
```

On Windows PowerShell replace the copy command with `Copy-Item .env.example .env`.

Open **http://localhost:3000** and paste an HTTPS URL hosted on one of the names in `ALLOWED_HOSTS`.

```bash
docker compose ps
docker compose logs -f reader
docker compose down
```

Health endpoint: `http://localhost:3000/api/health`. Test from your host with Node.js 22: `node --test tests/smoke.test.mjs`.

## Configuration

`.env` (not committed):

```dotenv
PORT=3000
ALLOWED_HOSTS=truyenqqko.com
```

`ALLOWED_HOSTS` is a comma-separated list of exact permitted hostnames. Only HTTPS and standard port 443 are accepted. If images use a different CDN hostname, images may be missing until the exact hostname is added; do not allow untrusted hosts.

## Limits and security

**Do not expose to the public Internet.** The application includes basic URL allowlisting and DNS checks but is **not** a hardened SSRF defense: DNS rebinding/redirect and Chromium network connections are not fully isolated with network-level egress controls. Use only trusted domains. Docker itself is not a complete browser sandbox.

Playwright blocks matching network requests but the simplified rendered reader loads allowed image URLs directly in the client browser (no image proxy). Source JavaScript is removed; some chapter navigation or dynamic features may fail. Site-specific selectors are not verified. Filters download on first use, requiring network access; only one request can run concurrently per Node process.

A package-lock.json is not yet committed because npm registry access was unavailable during authoring. A live Docker build and the actual TruyenQQ site were **not verified** in this environment. Run the included CI workflow or `docker compose up -d --build --wait` and inspect logs before relying on it.
