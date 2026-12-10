# Zelon Router

A local web dashboard that pools multiple free **Claude**, **DeepSeek**, **Z.ai**, **Qwen**, and **ChatGPT** web accounts behind **one OpenAI-compatible API**.

**Documentation:** https://junaid5412.github.io/zelon-router/

- Add any number of Claude (`sessionKey`), DeepSeek (`userToken`), Z.ai, Qwen (`refresh_token`), or ChatGPT session-cookie accounts
- One endpoint: `http://localhost:9099/v1`
- Round-robin / random / least-used routing with automatic failover across providers
- Live model catalogs per account, including Claude, GLM, Qwen, GPT, DeepSeek chat/reasoner/expert/vision
- Image, PDF, and text-file attachments for Claude and DeepSeek; text prompts for every provider
- Functional effort control (`low`, `medium`, `high`, `xhigh`/Extra, `max`) plus Auto
- Live 5-hour and weekly usage meters per Claude account
- Cloudflare-safe requests using cookies captured from a real Chrome window
- Automatic retry for transient rate limits, 24h hold on expired sessions, live logs
- Import/export all accounts or hand-picked accounts (JSON backup with secrets)
- Estimated input/output/cache token counters per account, per request, and in logs
- API keys, an in-browser playground, traffic chart, and a responsive routing console
- Desktop tables and mobile card layouts across every page

> These are unofficial web APIs. Use accounts you own. Any provider can change its website, rate-limit a session, or break automation at any time.

---

## Requirements

- Node.js **22 or newer** (uses built-in `fetch` and WebSocket, no npm packages)
- A free account at [claude.ai](https://claude.ai), [chat.deepseek.com](https://chat.deepseek.com), [chat.z.ai](https://chat.z.ai), [chat.qwen.ai](https://chat.qwen.ai), and/or [chatgpt.com](https://chatgpt.com)
- Chrome, Edge, or Brave for the one-click browser login (manual token paste works in any browser)

## Quick start

1. Double-click **`Start Zelon Router.bat`**  
   or run:
   ```
   npm start
   ```
2. Open **http://localhost:9099**
3. Open **Accounts → Sign in with browser** and pick a provider. Once signed in, use **Send current session** in the extension, or open **Add account** to paste a token you already have.
4. Go to **API Keys → Create key**
5. Point any OpenAI client at `http://localhost:9099/v1`

For Android, open the router’s HTTPS address in a browser and use the menu button to switch sections. The desktop sidebar can collapse to icons.

The server binds to `127.0.0.1` only by default. Data is stored in `data/db.json`.

## Fast browser login (recommended)

Sign in to the provider in the Chrome profile belonging to the account you want to share. The extension works on the active Claude, DeepSeek, Z.ai, Qwen, or ChatGPT tab in a regular window.

1. Download the extension under **Accounts → Add account → Other connection options**, unzip it, open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the unzipped folder.
2. Open the extension → **Extension settings**, enter your router URL (no `/v1`) and `ADMIN_TOKEN`, then **Save & test**.
3. Click **Accounts → Sign in with browser** to open the official sign-in page in a new tab on your device.
4. Click the extension icon → **Send current session**. The router verifies the session key, stores it, and syncs models.

The extension uses Chrome’s cookie API to read the HttpOnly `sessionKey`. The transfer includes the session key and optional label. Use a separate regular Chrome profile for each account. Incognito sharing is blocked.

### Remote server login (fallback)

**Accounts → Add account → Other connection options → Open remote login tab** opens a live view of the Chrome running on the router. This option depends on the remote browser being able to complete the provider's sign-in checks.

The Cloudflare cookies are what let server-side requests behave like a normal browser and avoid the “429 Rate limited” loop. When you add an account by pasting a `sessionKey`, a small Chrome window briefly opens to capture them too. Press **Test** on an account at any time to refresh the session and its Cloudflare cookies.

If Chrome/Edge/Brave is installed somewhere unusual, set `BROWSER_PATH` to its executable.

## Usage limits, caching, and account switching

Claude reports its limit windows inside each completion stream. The router captures them and shows **5-hour** and **7-day** utilization (plus resets) on the Overview and Accounts pages. Free accounts usually use both windows; Pro/Max/Ultra accounts may expose different or additional windows. There is no separate public “usage” endpoint for free accounts, so the numbers appear after the first reply and refresh with every reply.

Conversation reuse and caching (on by default):

- Conversation reuse is isolated by client API key and separated from Playground sessions. After upgrading from an unscoped cache, the first request starts a fresh conversation. Clients should send their existing message history on that request.
- The router keeps a Claude conversation per account + session and sends only the **new turn**, reusing the prior conversation and its prompt cache. This is what gives long conversations without re-sending the whole transcript every time.
- Pass **`X-Session-Id`** (header) or **`user` / `session_id`** (JSON body) for stateless clients. Without one, the router derives a stable key from the system prompt + first user message; clients that send full history still reuse correctly.
- Sessions stick to the account that owns their conversation, even across round-robin. If that account is cooling, the request fails over and the full `messages` history is rebuilt for the new account, so context is preserved for normal OpenAI clients.
- Turn reuse off in **Settings → Reuse Claude conversations** if you prefer stateless one-shot calls.
- Claude sometimes emits `cache_performance`; the router stores it and shows cache read/write tokens when present.
- Web accounts are limited by messages/windows, not billed per input/output token. Reuse mainly saves prompt work and keeps conversation memory.

Account switching:

- Yes — the **full OpenAI `messages` history** is rebuilt into the prompt when an account without an existing conversation takes over, so normal clients can continue seamlessly.
- No — Claude’s own **Memory, Projects, and account preferences** are per account and are not transferred. Put important context in the system prompt/messages.
- Reused conversations stay on Claude’s side; set reuse off if you want each reply deleted.

## How long does a session last?

A `sessionKey` is a normal claude.ai login cookie, not a short-lived token. It usually keeps working for weeks or months, but Anthropic can expire it at any time — logging out on claude.ai, changing the password, or a security reset will invalidate it.

- **Re-auth** means Claude rejected the saved credentials. Signing out of the same Claude session can revoke the router’s copy. To switch accounts, keep each signed in to its own regular Chrome profile. An already revoked session requires a fresh sign-in.
- **Access denied** means Claude returned HTTP 403 without identifying an invalid or expired session. Check the full error in **Logs**. The router pauses this account for 24 hours, and **Test** can recheck it sooner.
- Free-plan limits are separate: momentary rate limits are retried automatically, then cool the account for 1 minute; a real message-limit error uses the configured cooldown (default 60 minutes), even though the session itself is still valid.

## Getting a sessionKey manually

1. Sign in to the free account at **claude.ai** in your browser.
2. Open DevTools (`F12`) → **Application** (Chrome) or **Storage** (Firefox).
3. Open **Cookies → https://claude.ai**.
4. Copy the value of the cookie named **`sessionKey`** (starts with `sk-ant-sid01-`).
5. Paste it into **Add account**. The router verifies it and detects the organization ID.

To connect several accounts at once, paste **one sessionKey per line** in the Add account dialog. Accounts are labelled in order and verified individually; failed keys are reported without blocking the rest.

If verification fails but you know the org UUID, expand **Advanced options**, paste the organization ID, or tick “Save even if the session check fails”.

## DeepSeek accounts

DeepSeek uses the same free web account you sign in to at **chat.deepseek.com**. The router supports it as a second provider, not the paid `api.deepseek.com` API.

- **Login**: choose **DeepSeek** in **Add account** or **Sign in with browser**. The temporary Chrome window opens `chat.deepseek.com/sign_in`; after sign-in the router reads the `userToken` from Local Storage, verifies it against `/api/v0/users/current`, and stores it encrypted in `data/db.json`. You can also paste the token manually: DevTools → Application → Local Storage → `https://chat.deepseek.com` → `userToken` → copy the `value`.
- **Multiple accounts**: repeat the flow with a fresh temporary profile (browser login) or a separate Chrome profile (extension). Each account is routed independently.
- **Request flow**: for every completion the router creates a DeepSeek chat session, requests a `DeepSeekHashV1` proof-of-work challenge, solves the custom 23-round SHA3 variant locally, then calls `/api/v0/chat/completion` with the `x-ds-pow-response` header. The SSE patch stream is parsed into normal OpenAI chunks; thinking fragments are hidden and only the final answer is returned. Sessions are deleted after each reply when **Delete conversations** is on.
- **Models**: `deepseek-chat` (V3, no deep thinking), `deepseek-reasoner` (deep thinking), `deepseek-expert`, and `deepseek-vision`. Images automatically select the vision model. `effort: high/xhigh/max` with `model: auto` selects the reasoner; an explicit model wins.
- **Usage**: DeepSeek free web accounts do not expose the 5-hour/7-day windows that Claude does, so the dashboard shows request and estimated token counters instead.
- **Cloudflare**: the JSON API works from Node, but the sign-in page is behind AWS WAF. The browser login/extension handles it; if the API ever returns a challenge, **Test** launches the capture profile and refreshes `chat.deepseek.com` cookies.

DeepSeek's web protocol is unofficial and can change. Use accounts you own and expect occasional breakage.

## Z.ai, Qwen, and ChatGPT accounts

These providers use the same free web accounts you sign in to at their websites. Browser login is the recommended path because the router captures the cookies and the account token together.

- **Z.ai** ([chat.z.ai](https://chat.z.ai)): after sign-in, the router calls `/api/v1/auths/` in the page context, stores the returned account token, and verifies it is not a guest session. Models are read from `/api/models` (GLM). Completions use the signed `/api/v2/chat/completions` stream. Z.ai requires an Aliyun captcha token: the first request opens a minimized Chrome window, solves the traceless verification, and caches the token for 45 seconds. Set `ZAI_CAPTCHA=0` only if your account does not need it.
- **Qwen** ([chat.qwen.ai](https://chat.qwen.ai)): the credential is the `refresh_token` cookie. The router exchanges it at `auth.qwen.ai`, then calls the Qwen chat API with the short-lived access token. Models are read from `/api/models`; only the final answer phase is returned.
- **ChatGPT** ([chatgpt.com](https://chatgpt.com)): the credential is `__Secure-next-auth.session-token` (chunked cookies are joined automatically). The router resolves `/api/auth/session`, solves the sentinel proof-of-work when required, and reads the `/backend-api/conversation` patch stream.
- **Text-only**: images and files are currently uploaded for Claude and DeepSeek only. Z.ai, Qwen, and ChatGPT receive the text transcript and attachment markers. OpenAI tool definitions are routed through the same prompt-based tool layer as the other providers.
- **Multiple accounts**: use browser login or the capture extension with a separate Chrome profile per account.
- **Usage**: these free web accounts do not expose Claude-style usage windows; the dashboard shows request and estimated token counters.

All four non-Claude web protocols are unofficial. Models, captcha requirements, and endpoints can change without notice.

## Images and files

The router accepts the same multimodal content parts that OpenAI and Anthropic clients send, and adapts them to the selected provider automatically.

- Supported image parts: `image_url` (data URL or `http(s)` URL), `input_image`, and Anthropic `image.source` (`base64` or `url`).
- Supported file parts: `input_file` / `file` with `file_data` (base64 or a data URL), `file_url`, plus `filename` and `mime_type`. A plain-text `file_data` value is also decoded as text.
- Limits per request: 10 attachments, 20MB each, 50MB total raw bytes. The HTTP body limit is 128MB for `/v1/chat/completions` and the playground.
- Duplicate attachments are uploaded once per request, and uploaded file IDs are cached per account for one hour.

Provider flow:

- **Claude**: uploads each attachment to `/api/{org}/upload` as multipart, receives a `file_uuid`, and sends the UUIDs in the completion `files` array. Claude models are taken from the live catalog, so new Claude models work without code changes.
- **DeepSeek**: requests a PoW challenge for `/api/v0/file/upload_file`, uploads the multipart file with `x-ds-pow-response`, waits for `/api/v0/file/fetch_files` to report `SUCCESS`, then sends the IDs in `ref_file_ids`. If any attachment is an image, the request automatically uses `model_type: vision` and the vision model. DeepSeek model definitions live in one table in `lib/deepseek.js`; add a new model by adding one definition with its `modelType` and aliases.

Attachment requests disable Claude conversation reuse so the full prompt and every referenced image or file are sent together.

## Use it

### curl

```bash
curl http://localhost:9099/v1/chat/completions \
  -H "Authorization: Bearer sk-zr-YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"auto","effort":"medium","messages":[{"role":"user","content":"Hello"}]}'
```

`"model":"auto"` uses the model Claude reports as your account default. `effort` is optional (`low`, `medium`, `high`, `xhigh`, `max`; `"extra"` maps to `xhigh`), and `"auto"` follows Claude's per-model default.

### JavaScript (openai package)

```js
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "http://localhost:9099/v1",
  apiKey: "sk-zr-YOUR_KEY",
});

const reply = await client.chat.completions.create({
  model: "auto",
  // @ts-expect-error router extension
  effort: "medium",
  messages: [{ role: "user", content: "Hello!" }],
});
console.log(reply.choices[0].message.content);
```

### Python (openai package)

```python
from openai import OpenAI

client = OpenAI(
    base_url="http://localhost:9099/v1",
    api_key="sk-zr-YOUR_KEY",
)

reply = client.chat.completions.create(
    model="auto",
    messages=[{"role": "user", "content": "Hello!"}],
    extra_body={"effort": "medium"},
)
print(reply.choices[0].message.content)
```

Streaming (`"stream": true`) and `stream_options.include_usage` are supported. Images, PDFs, and text files are uploaded to the selected provider and attached to the completion. Tool/function calling is not translated.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/v1/chat/completions` | OpenAI-compatible chat, streaming or JSON |
| `GET` | `/v1/models` | Available model aliases |
| `GET` | `/health` | Liveness and account counts |
| `GET` | `/api/state` | Dashboard data (accounts, keys, logs, stats) |
| `POST` | `/api/accounts` | Add a Claude session |
| `GET` | `/api/accounts/export` | Export all accounts (or `?ids=id1,id2`) |
| `POST` | `/api/accounts/import` | Import a JSON export (merge/replace) |
| `POST` | `/api/accounts/import-browser` | Add a session from the capture extension |
| `POST` | `/api/models/sync` | Refresh live models and effort levels |
| `POST` | `/api/login/browser` | Start a one-click browser login |
| `GET` | `/api/login/browser/:id` | Poll a browser login |
| `DELETE` | `/api/login/browser/:id` | Cancel a browser login |
| `POST` | `/api/accounts/:id/test` | Re-verify a session and refresh Cloudflare cookies |
| `PATCH` | `/api/accounts/:id` | Rename, enable/disable |
| `DELETE` | `/api/accounts/:id` | Remove an account |
| `POST` | `/api/keys` | Create an API key |
| `DELETE` | `/api/keys/:id` | Revoke a key |
| `PUT` | `/api/settings` | Update routing settings |
| `DELETE` | `/api/logs` | Clear logs |

## Models and effort

The router reads Claude's **live model catalog** per account from the
`model_selector` endpoint, so the dashboard and `/v1/models` always match what
Claude actually offers that account. Free accounts typically expose Sonnet 5.5,
Haiku 5.5, Sonnet 5, Sonnet 4.6, and the legacy Opus entries; Pro/Max/Ultra
models appear as disabled upstream and are hidden from routing.

- `model: "auto"` → the account's selected model (Claude catalog, DeepSeek default, or the web provider's default).
- A specific ID such as `claude-sonnet-5-5`, `deepseek-reasoner`, `glm-5.2`, `qwen3.7-plus`, or `gpt-5-2` → that model; accounts that cannot
  use it are skipped and the next healthy account is tried.
- `effort` / `reasoning_effort` → `low`, `medium`, `high`, `xhigh` (Extra), or
  `max`; unsupported values fall back to the model's recommended effort.
- `"auto"` (default) follows the provider/model default. The final applied
  effort is shown in the dashboard log and playground badge.

Press **Settings → Sync now** to refresh the catalog immediately; it also
refreshes automatically every six hours and whenever an account is verified.

## Backups, import, and export

**Accounts → Export** creates a JSON backup of all accounts or only the rows selected with the checkboxes. **Import** restores a backup in merge mode (skip duplicates) or replace mode (delete the current pool first). The file contains `sessionKey`, browser cookies, and user-agent data — store it like a password.

Token metrics are **estimates** (characters/4) because the Claude web API does not return exact billing tokens. When Claude emits `cache_performance`, cache read/write values are stored and displayed separately. Per-request input/output estimates also appear in Logs.

## Admin login

If `ADMIN_TOKEN` is set, the dashboard opens a full login screen instead of the old JavaScript prompt. A successful login creates an HttpOnly session cookie; **Lock** in the sidebar signs out. The `x-admin-token` header still works for scripts. Sessions live in memory, so restarting the server signs everyone out.

If login fails:

- Check the container’s actual value: `docker exec zelon-router printenv ADMIN_TOKEN`.
- Recreate the container after changing the environment; restarting alone may keep the old value.
- Compose requires a private `ADMIN_TOKEN`. Generate one with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`.
- Clear the site cookie or press **Lock** after changing the token.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `9099` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address; use `0.0.0.0` to expose on LAN |
| `ADMIN_TOKEN` | *(empty)* | Required for network listeners and Compose. Enables dashboard login and requires a client key for chat completions |
| `BROWSER_PATH` | auto-detect | Chrome/Edge/Brave executable for one-click login |
| `TRUST_PROXY` | *(off)* | Set `1` behind Traefik/Nginx/Caddy so login limits, IP blocks and the audit log see the real client IP. Leave off when the router is reached directly |
| `CLIENT_IP_HEADER` | `x-forwarded-for` | Header that carries the client IP when `TRUST_PROXY=1` |

Examples (PowerShell):

```powershell
$env:PORT=9100; npm start
$env:HOST="0.0.0.0"; $env:ADMIN_TOKEN=(node -p "require('node:crypto').randomBytes(32).toString('hex')"); npm start
```

## How routing works

1. Pick enabled accounts that are not cooling down and not already busy.
2. Order them by strategy: least recently used (default), random, or fewest requests.
3. Merge the OpenAI `messages` into one Claude prompt and call the web completion endpoint.
4. A transient 429 is retried up to 4 times; if it persists the account cools down for 1 minute. A real message-limit error uses the configured cooldown (default 60 min).
5. On an expired session it goes into re-auth for 24h.
6. Before any token reaches the client, failures fail over to the next account. Mid-stream failures end the stream with an error event.

Use **Test** to re-verify a session and clear its cooldown. Temporary conversations are deleted after each reply when that setting is enabled.

## Security & limitations

- `data/db.json` stores session cookies and DeepSeek tokens **in encrypted form** (plaintext only in memory). Keep the folder private; add `data/` to backups carefully.
- Loopback development without an admin token allows keyless requests. With an admin token, chat completions require a client key even when the key list is empty.
- These are web sessions, not the paid provider APIs. Any provider may rate-limit, expire, or flag accounts.
- Node’s TLS fingerprint can trigger Cloudflare (`HTTP 403`). If every account fails right after adding, try another network or run locally on a residential connection.
- No tool/function calling, no image input, no exact system-prompt semantics — text is embedded into the prompt.

## Going live (domain, Hostinger, VPS)

This is a **long-running Node.js 22+ app**, not a PHP site. It needs a persistent process, outbound HTTPS, SSE streaming, a writable `data/` directory, and Chrome/Chromium with a display for Cloudflare cookie refresh.

- **Hostinger shared hosting is not suitable.** Typical shared/PHP plans cannot keep the Node process alive, spawn Chrome, or support the browser cookie capture. A PHP rewrite could proxy requests, but it would lose the one-click login/Cloudflare refresh and is not recommended.
- **Use a VPS**: Hostinger VPS/KVM or similar (Ubuntu 22/24, Node 22/24, 2 vCPU / 2–4 GB RAM). Run the router with `HOST=127.0.0.1`, put Nginx + HTTPS in front with buffering off for `/v1`, install Chrome/Chromium plus `Xvfb` for cookie refresh, and keep it alive with `systemd` or `pm2`.
- **Alternative for 2–3 devices**: run it on an always-on Windows PC/mini-PC and expose `localhost:9099` through **Cloudflare Tunnel** (or ngrok) on your domain. No port forwarding, and Chrome works normally for cookie refresh.
- Moving to a new server/IP invalidates old Cloudflare clearance; press **Test** for each account on the new host to recapture cookies.
- Sharing: create API keys, set `ADMIN_TOKEN`, use HTTPS, and add Nginx/Cloudflare rate limits. Then add `https://your-domain/v1` + key as an OpenAI-compatible upstream in 9router.
- Capacity: 2 devices and 2 concurrent users are trivial for a small VPS. Claude’s message windows/limits are the real bottleneck, not the server.

## Docker / Hostinger Docker Manager

For device-based sign-in, configure the extension with the public HTTPS address of the Hostinger dashboard. After you confirm the transfer and the router verifies the account, the router saves it under `/app/data`. Keep the Compose data volume attached when recreating the container. A regular Claude tab cannot send its sign-in result to the VPS on its own.

The repo ships a production Docker image with Chromium + Xvfb, so browser login and Cloudflare cookie refresh work on a headless server.

1. **Push the folder to GitHub** (private is fine).
2. **Build the image**
   - GitHub Actions (`.github/workflows/docker.yml`) builds `ghcr.io/junaid5412/zelon-router:latest` on push to `main`/`master`.
   - Either make that package public, or add GitHub Container Registry credentials in Docker Manager.
   - Alternatively SSH into the VPS and run:
     ```bash
     git clone https://github.com/<you>/claude-router.git
     cd claude-router
     cp docker-compose.yml docker-compose.local.yml
     # edit ADMIN_TOKEN
     docker compose -f docker-compose.local.yml up -d --build
     ```
3. **Deploy in Hostinger Docker Manager**
   - Create a **Compose** project and paste `docker-compose.image.yml`; only replace `ADMIN_TOKEN` (the public image is `ghcr.io/junaid5412/zelon-router:latest`).
   - If Docker Manager supports building from a Git repo, use `docker-compose.yml` instead.
   - Set `ADMIN_TOKEN` in the Docker Manager environment or a local `.env` file (copy `.env.example`). Set the value before starting Compose.
   - Keep the volume `./data:/app/data` persistent. Do not recreate it on deploy.
   - Publish port `9099`; use Hostinger’s domain/reverse proxy or Cloudflare with HTTPS.
   - Verify inside the container: `docker exec zelon-router printenv ADMIN_TOKEN`.
4. **After first deploy**, open the dashboard → **Test** each account once. The container’s Chromium (under Xvfb) captures that server’s Cloudflare cookies. Re-run Test if you change server/IP.
5. **Resources**: 2 GB RAM minimum (4 GB comfortable), 10+ GB disk, `shm_size: 1gb`. Only one container is needed; 2–3 devices / 2 concurrent users are well within capacity.
6. **Backups**: back up the `data/` volume (`db.json` plus browser profiles). It contains session and Cloudflare cookies.

The image uses `BROWSER_NO_SANDBOX=1` and `BROWSER_CONTAINER=1` so Chromium runs inside Docker; `docker-entrypoint.sh` starts Xvfb before Node.

## Domain with Traefik (Hostinger Docker Manager)

Hostinger’s Traefik template is a separate Compose project that listens on **80/443**, creates the shared external Docker network `traefik-proxy`, and reads container labels to route domains and issue Let’s Encrypt certificates. Catalog apps get temporary `*.srvX.hstgr.cloud` hostnames because their templates already include those labels; a custom Compose project does **not** get a domain automatically.

1. Deploy the **Traefik** template from Docker Manager → Catalog (once per VPS).
2. Use `docker-compose.traefik.yml` for this app. Replace `router.example.com` with your subdomain and set `ADMIN_TOKEN`.
3. Do **not** publish port `9099` when Traefik is routing; remove `ports:` so only Traefik is public.
4. Create a DNS **A record** for the subdomain → VPS IP. With Cloudflare, use **DNS-only (gray cloud)** until the certificate is issued, then switch to **Full (strict)**.
5. Deploy. Traefik detects the labels automatically, obtains the certificate, and routes `https://router.example.com` to port `9099` inside the container.

If the shared network has a different name, check `docker network ls` and update both the network block and `traefik.docker.network`. Router/service label names must be unique (`zelon-router` here).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Port 9099 is already in use` | Run with `PORT=9100 npm start` or stop the other process |
| Browser login tab does not open | Allow pop-ups for the dashboard. The remote screen needs Chrome/Chromium on the server (`BROWSER_PATH`); the extension path does not. |
| Remote login shows Cloudflare CAPTCHA / is slow | Use the **capture extension** instead; it logs in with your normal browser. |
| Browser login says “already connected” | That account is already in the pool — remove the old entry first |
| `Claude returned HTTP 403` / Cloudflare | Network/IP blocked; retry or use another connection |
| `HTTP 429 — Rate limited` | Click **Test** on the account to refresh its Cloudflare cookies; add another account if Claude's message quota is actually exhausted |
| Login screen rejects the token | Run `docker exec zelon-router printenv ADMIN_TOKEN`; rebuild/recreate after changing it. Compose requires an explicit token. |
| Dashboard loads but API calls return 401 | Clear the site cookies / press **Lock**, then sign in again with the current token. |
| Model missing from the picker | Press **Settings → Sync now**; the model may be Pro-only on that account |
| `HTTP 401` / session expired | Copy a fresh `sessionKey` and press **Test** |
| “No Claude organization” | Open claude.ai with that session once, then re-add |
| Playground says no accounts | Add an account and wait for the green **Healthy** badge |
| Requests fail after a few messages | Free-plan message limit reached; wait for the cooldown |

## Project layout

```
claude-router/
├─ server.js              HTTP server, static files, OpenAI routes
├─ lib/
│  ├─ claude.js           Claude web session client + SSE parser
│  ├─ deepseek.js         DeepSeek web client, PoW solver, and SSE parser
│  ├─ provider-specs.js   provider ids, labels, login URLs, cookie domains
│  ├─ web-providers/      Z.ai, Qwen, and ChatGPT web adapters
│  ├─ attachments.js      OpenAI/Anthropic image + file parsing and downloads
│  ├─ router.js           account selection, cooldowns, stats
│  ├─ chat.js             OpenAI messages → Claude prompt; failover
│  ├─ api.js              dashboard + OpenAI handlers
│  ├─ browser-login.js    temporary Chrome, remote frames, cookie capture
│  ├─ store.js            JSON persistence (data/db.json)
│  ├─ models.js           live catalog, model + effort resolution
│  ├─ http.js             JSON/SSE helpers
│  └─ util.js             shared helpers
├─ extension/             Chrome capture extension (fast login)
├─ public/                dashboard (vanilla HTML/CSS/JS)
├─ docs/                  public documentation site (GitHub Pages)
├─ data/                  created on first run
└─ Start Zelon Router.bat
```

No build step. No dependencies to install.

## Memory and history per API key

Every request belongs to a caller scope: the API key, and (optionally) one end
user of that key. Conversation reuse and saved memory never cross scopes, so two
keys — or two users of one key — never see each other's history.

| Field / header | Meaning |
| --- | --- |
| `user`, `metadata.user_id`, `X-User-Id` | End-user id. Keeps each person's history and memory apart. It is **not** a conversation id. |
| `session_id`, `conversation_id`, `X-Session-Id` | One conversation. Optional — without it the router matches the conversation from the messages you send. |
| `remember` | Text (or list) to save as memory for this user before replying. |
| `memory: false` / `X-Memory: off` | Skip saved memory for this request. |

A conversation is only continued when the previous assistant reply you send back
matches the one the router stored, so two chats that start the same way are never mixed.

```
GET    /v1/memory?user=<id>            list notes (no user = notes for everyone on the key)
POST   /v1/memory  {"user","content"}  save a note ("memories": [...] for several)
DELETE /v1/memory/<note id>?user=<id>  delete one note
DELETE /v1/memory?user=<id>            delete that user's notes (?all=1 without user = whole key)
DELETE /v1/history?user=<id>           forget remembered conversations
```

Notes and remembered conversation text are encrypted on disk. Revoking a key
deletes its memory and history. In the dashboard, **API keys → Memory** shows and
edits every note, turns memory on/off per key and clears the key's chat history.

## Chat reuse, smart compact and DeepSeek limits

- **Chat reuse (Claude and DeepSeek):** when a request continues an earlier chat,
  only the new message is sent upstream; the AI keeps the rest. DeepSeek chats
  idle for 6+ days start fresh (DeepSeek stops continuing chats after 7 days).
- **Smart compact (Settings → Routing):** when a chat must start fresh on an
  account (first use, account switch, fallback, expired chat) and its history is
  longer than the threshold (default 24,000 characters; always under DeepSeek's
  ~40k input cap), the router sends a short AI-written summary of the older
  messages plus the latest messages word-for-word. Summaries are cached per
  conversation and only extended with new messages; if summarising fails, a
  trimmed extract is used so replies are never blocked.
- **DeepSeek daily limit:** "use limit has been reached" puts that account to
  rest until DeepSeek's quota resets (midnight China time) instead of retrying;
  the next account or fallback model answers.
- Tokens not resent thanks to reuse or compaction show as **♻ Saved**.

## Agents: tool calling, Claude Code and IDEs

Both client APIs support tool calling, so coding agents work end to end:

- **OpenAI** `POST /v1/chat/completions` — `tools`, `tool_choice`, assistant
  `tool_calls` and `role: "tool"` results; streaming and non-streaming; replies
  with `finish_reason: "tool_calls"`.
- **Anthropic** `POST /v1/messages` (+ `/v1/messages/count_tokens`) — `system`,
  content blocks, `tools` with `input_schema`, `tool_use` / `tool_result`,
  images and PDFs, Anthropic SSE events. Exact model versions sent by clients
  (e.g. `claude-sonnet-4-5-2025…`) map to the newest available model of the
  same family.

How it works: web chats have no native tool API, so the router gives the model
the tool list and a strict `<tool_call>{json}</tool_call>` format, turns what it
writes into real tool calls, holds tool syntax back while streaming, and drops
anything the model writes after its last call. Tool history is rendered back in
the same format, so chat reuse continues the same upstream chat and each agent
step only sends the new tool results.

**Claude Code**

```bash
export ANTHROPIC_BASE_URL="https://your-router-host"
export ANTHROPIC_AUTH_TOKEN="sk-zr-YOUR_KEY"
export ANTHROPIC_MODEL="claude-sonnet-5-5"
export ANTHROPIC_SMALL_FAST_MODEL="claude-haiku-5-5"
claude
```

**VS Code (Cline, Roo Code, Continue, Kilo…) / Cursor** — provider "OpenAI
Compatible", base URL `https://your-router-host/v1`, your key, a model id.

**Per-key limits** (API keys → Limits): daily request limit and allowed models
(combos allowed too); usage per key (today, tokens, saved, tool calls).
