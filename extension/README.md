# Zelon Router Capture (Chrome extension)

Sign in to Claude or DeepSeek in your browser, then share that profile’s session with your configured router.

## Install (one time)

1. Download this repository as a ZIP and extract it, or clone it.
2. Open `chrome://extensions` in Chrome/Edge.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the `extension` folder.
5. Open the extension → **Extension settings**:
   - Router URL: `https://router.example.com` (no `/v1`)
   - `ADMIN_TOKEN`: the same value as the container
   - Optional account label
6. Click **Save & test** and allow access to the router domain.

## Add an account

1. Click **Open account login** in the extension (or open https://claude.ai or https://chat.deepseek.com).
2. Confirm the account displayed in the active Claude or DeepSeek tab. The popup blocks session sharing in incognito.
3. Click the Zelon Capture icon → **Send current session**.

### Adding several accounts: Send & switch account

1. Sign in with the first account, open the extension and click **Send & switch account**.
2. After the router saves it, the extension clears that site's sign-in from this browser (cookies, local storage, IndexedDB) — **without logging out** — and opens the login page.
3. Sign in with the next account and click **Send & switch account** again.

Never press the site's **Log out** after sending a session: logging out ends that session on the server, so the router loses it too. If the router rejects the session, nothing is cleared. The extension needs the `browsingData` permission for this.
4. The router verifies the session and returns the connected account. After success, **Open dashboard** opens your router.

The extension submits the Claude `sessionKey` or DeepSeek `userToken` and optional account label to the configured endpoint.

```
POST /api/accounts/import-browser
```

The request uses the `x-admin-token` header. The server stores the session key after verification.
