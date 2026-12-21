# Chrome Web Store listing: BadAds 1.7

Copy each block into the matching field of the developer dashboard.

---

## Name

BadAds: Popup & Tab-Under Blocker

## Summary (max 132 characters, shown in search results)

Closes popup ads, popunders and tab-unders that hijack your clicks. Your own links, sign-ins and checkouts still open.

## Category

Privacy & Security

## Description

You click Play and a casino opens in a new tab. BadAds closes it, and you stay on your page.

Built for the sites that fight dirty: streaming, downloads, sports, file hosts.

CLOSES
• Tabs that open when you click anywhere on a page
• Invisible links stretched over video players
• Popups that hide behind your window (popunders)
• Tab-unders that swap your page for an ad. Your page comes back.
• Popups that start blank or bounce through redirects
• Known popup ad networks

LEAVES ALONE
• Links you open on purpose, including middle-click and Ctrl/Cmd-click
• Sign-in, checkout and share windows
• Sites you trust

WHEN SOMETHING IS BLOCKED
A small notice appears in the corner of the page. Wanted that tab? Tap Open.

Sites that keep throwing popups get stricter treatment over time.

IN THE POPUP
• One button to pause or resume (or press Alt+Shift+B)
• Trust the current site in one tap, with Undo
• Light and dark mode

Everything runs on your device. No account, no analytics, open source (MIT).

BadAds doesn't hide banner ads inside pages. Pair it with a regular ad blocker.

## Single purpose (for the review form)

BadAds closes unwanted popups, popunders and tab-under redirects that web pages open without the user's intent.

## Permission justifications (for the review form)

- **tabs**: read the opener page's address to decide whether a new tab is related to it, close tabs judged to be ads, send a hijacked tab back to its previous page, and reopen a blocked tab when the user asks.
- **webNavigation**: be notified when a page creates a new tab or window, and follow that tab's redirects for a few seconds.
- **storage**: save the on/off setting, the trusted sites list, theme and notice preferences, and block counters.
- **Host access (content scripts on all sites)**: notice when a page script calls `window.open()` or fakes a link click, tell real user clicks apart from scripted ones, and show the "Popup blocked" notice. Only the clicked link's address and visibility are checked; no page content is stored or sent anywhere.

## Remote code

No. All code ships in the package.

## Data usage disclosures

Does not collect or use user data. (Browsing data used for the block decision never leaves the device.)

## Screenshots (1280×800, in order)

1. `screenshots/01-hero.png`: Popups, closed.
2. `screenshots/02-notice.png`: You stay on the page.
3. `screenshots/03-trust.png`: Trust a site in one tap.
4. `screenshots/04-pause.png`: One button.
5. `screenshots/05-dark.png`: Light or dark.

The screenshots are real captures of the extension with sample data on `.example` domains. Regenerate them with `node tools/build-assets.js shots`.

## Promo tiles

- Small promo tile (440×280): `promo/small-tile.png`
- Marquee promo tile (1400×560): `promo/marquee.png`

Both are 24-bit PNG with no alpha. Regenerate with `node tools/build-assets.js promo`.

## Upload package

`node tools/build-assets.js` does not build the zip. Package only the runtime files: `manifest.json`, `worker/`, `content/`, `ui/`, `fonts/`, and `icons/logo{On,Off}{16,32,48,128}.png`.
