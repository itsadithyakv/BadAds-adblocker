# BadAds 1.7

BadAds is a browser extension that closes popup ads, popunders and tab-unders: the tabs that shady sites open when you click Play or Download. It is strict about tabs you didn't ask for and stays out of the way of the ones you did (links you middle-click, sign-in windows, checkouts, share buttons).

It is not a content ad blocker. It doesn't hide banners inside pages, and it pairs well with one that does.

![BadAds](store/screenshots/01-hero.png)

## What it catches

| Trick | How BadAds handles it |
|---|---|
| Click hijack (`window.open` on any click) | Cross-site popup without a matching link click is closed |
| Invisible overlay `<a target=_blank>` | Huge, transparent or empty links are flagged as overlays |
| Same-site popup that redirects to an ad | Each new popup is followed for 10s; a hop to another site is judged again |
| `about:blank` popup that loads the ad later | Decision waits for the first real URL |
| Synthetic `a.click()` / `dispatchEvent` / `form.submit()` | Hooked in the page and treated as script-opened |
| Popups from ad iframes | Content scripts run in every frame |
| Tab-under (site opens itself, sends *your* tab to an ad) | The original tab is sent back |
| Popunder (`window.open` then `focus()`/`blur()` to hide it) | Flagged by the page hook and closed |
| Sites that keep doing it | After 3 blocks, a site's borderline popups are closed too |
| Known popunder / ad-link networks | Always closed, even in same-tab hijacks |

## What it leaves alone

- Links you click on purpose: `target=_blank`, middle-click, Ctrl/Cmd/Shift-click (visible links only)
- Sign-in popups: known providers, plus any OAuth URL (`client_id` + `redirect_uri`/`response_type`) on an auth-looking path after a click
- Checkout windows on known payment providers after a click
- Share dialogs (X/Twitter, Facebook, LinkedIn, Reddit, Pinterest, WhatsApp, Telegram, Tumblr) after a click
- Redirects inside a popup the user deliberately opened (e.g. `t.co` → article)
- Sites in the allowlist, and anything opened from browser or extension pages

## Project structure

```text
manifest.json
worker/
  policy.js        pure decision rules (no chrome.* calls, unit-tested)
  background.js    signal tracking, popup chains, tab-under revert, storage
content/
  injected-open-hook.js  MAIN world: reports window.open / synthetic clicks
  content.js             isolated world: trusted clicks, overlay detection
ui/
  options/         toolbar popup
  shared/          theme tokens, ZT Nature, toasts
tests/
  policy.test.js   scenario tests for policy.js
tools/
  build-assets.js  renders icons and store screenshots with headless Chrome
  icon.html        the "b." icon
  store.html       store screenshot frames
store/
  listing.md       Chrome Web Store text
  screenshots/     1280x800 store screenshots
fonts/             ZT Nature (woff2)
```

## How a decision is made

1. **Page signals.** `content.js` reports *trusted* gestures only (`event.isTrusted`), so a page can't fake a click. It also reports which link was clicked and whether that link looks like an overlay. `injected-open-hook.js` reports script popup attempts.
2. **New tab.** `webNavigation.onCreatedNavigationTarget` registers the popup at once, so no early navigation is missed, then resolves the opener URL.
3. **Judgement.** `Policy.evaluatePopup()` returns `block` / `allow` / `defer` with a reason code. Roughly:
   - Allowlisted source or target → allow. Known ad network → block.
   - Trusted sign-in, payment, support or share flows → allow (each with its own conditions).
   - A real visible link the user clicked → allow, unless it is cross-site *and* the URL looks like an ad link.
   - Otherwise score it: `+3` other site, `+2` no recent gesture, `+2` opened by script, `+3` ad-like URL, `+3` overlay link, `+3` popunder, `+1` site with 3+ earlier blocks. Block at `>= 3`.
4. **Follow-up.** The popup is watched for 10s. Each hop to a new site is judged again as a redirect. Hops inside a popup the user chose stay allowed. Watching stops once the user interacts with the popup.
5. **Tab-under.** If the opener commits a cross-site navigation within 3s of spawning a tab, with no matching link click, form submit or browser-UI navigation, it is sent back.
6. **Feedback.** The toolbar badge counts blocks on the current page (it resets when the tab moves to another site). A notice in the page's corner names what was blocked; its Open button reopens it. The worker only reopens URLs it blocked in that tab during the last minute.

"Same site" uses the registrable domain, with ccTLD handling (`co.uk`, `com.au`, …), hosting platforms where each subdomain is a different owner (`github.io`, `vercel.app`, …), and a few same-company families (`youtube.com` ↔ `google.com`).

## Storage (`chrome.storage.local`)

| Key | Contents |
|---|---|
| `enabled` | protection on/off |
| `whitelist` | allowlisted hostnames (key name kept for v1.4 compatibility) |
| `blockedCount` | lifetime total |
| `siteCounts` | blocks per source site (top 300); also drives repeat-offender mode |
| `theme` | `light` (default) or `dark` |
| `notices` | show the in-page "Popup blocked" notice |

`chrome.storage.session` holds per-tab badge counts. v1.7 deletes the older `logs` and `dailyCounts` keys on first run.

## Browser support

| Browser | Status |
|---|---|
| Chrome 121+, Edge, Brave, Opera, Vivaldi | Supported (Manifest V3 service worker) |
| Firefox 128+ | Loads via `background.scripts`; same code. Not yet tested end to end. |
| Safari, mobile Chrome | Not supported (no MV3 extension support / no extensions) |

Brave and Opera have their own popup and ad blocking. BadAds runs alongside them; whichever acts first wins.

## Known limitations

- A blocked tab exists for a moment before it's closed (MV3 offers no "cancel this popup" API), so you may see a brief flash.
- Pure same-tab redirects to ordinary sites, with no new tab involved, are left alone unless the target is a known ad network. Many legit sites redirect this way.
- Root-domain parsing is a heuristic, not the full Public Suffix List.
- The ad-network, sign-in and payment lists are hand-maintained.
- Popups during the first moment after the browser starts can be missed if the service worker hasn't started yet.
- The notice can't show on pages where extensions can't run (browser pages, the Web Store).

## Development

```bash
# Load: chrome://extensions → Developer mode → Load unpacked → this folder
node --test tests/policy.test.js        # policy scenario tests
npm i --no-save puppeteer && node tools/build-assets.js   # icons, store screenshots, promo tiles
```

## Permissions

- `tabs`: opener URL, close ad tabs, send hijacked tabs back
- `webNavigation`: see new tabs and their redirects
- `storage`: settings, trusted sites and counters
- Content scripts on all sites: detect script popups and tell real clicks from fake ones

## Keyboard

`Alt+Shift+B` pauses or resumes protection (change it at `chrome://extensions/shortcuts`).

## License

MIT
