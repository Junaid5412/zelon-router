# Zelon Router Capture (Chrome extension)

Fast, CAPTCHA-free account login: sign in to Claude in your **own Chrome**, then send the session to the router.

## Install (one time)

1. Download this repository as a ZIP and extract it, or clone it.
2. Open `chrome://extensions` in Chrome/Edge.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the `extension` folder.
5. Open the extension → **Extension settings**:
   - Router URL: `https://claude.khanhub.site` (no `/v1`)
   - `ADMIN_TOKEN`: the same value as the container
   - Optional account label
6. Click **Save & test** and allow access to the router domain.

## Add an account

1. Click **Open Claude login** in the extension (or open https://claude.ai).
2. Sign in normally in your browser — no server CAPTCHA.
3. Click the Zelon Capture icon → **Send current session**.
4. The router verifies the account, stores its cookies, and syncs models.

The extension reads `claude.ai` cookies through Chrome’s cookie API, including the HttpOnly `sessionKey`, then posts them to:

```
POST /api/accounts/import-browser
```

with the `x-admin-token` header. Credentials stay in this Chrome profile.

> The router still captures its own Cloudflare clearance on the server. If requests start getting 429, press **Test** on the account once.
