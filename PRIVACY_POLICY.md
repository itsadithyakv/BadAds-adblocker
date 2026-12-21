# Privacy Policy for BadAds

Last updated: December 21, 2026

## Overview

BadAds is a browser extension that blocks abusive popups, unwanted new tabs, tab-unders, and deceptive cross-domain redirects.

This privacy policy explains what data BadAds handles, how that data is used, and what is not collected.

## What BadAds Does

BadAds monitors popup and new-tab behavior in order to detect and block suspicious cross-domain openings. It also shows a blocked counter, a short in-page notice when something is blocked, and a list of trusted sites the user chooses.

## Data BadAds Processes

BadAds processes limited browsing-related data only for its core blocking function.

This may include:

- the URL or hostname of a page that attempted to open a popup or new tab
- the URL or hostname of the popup or new tab target
- whether a recent user interaction occurred on the source tab, and which link was clicked (to tell intended links apart from ad overlays)
- a local list of user-allowlisted sites
- local counters of blocked popups (in total, per site, and per open tab)

## How Data Is Used

BadAds uses this information only to:

- determine whether a popup or new tab should be blocked
- avoid blocking trusted flows such as sign-in, payment, or support popups
- let users allowlist sites they trust
- show block counts and the in-page notice, and reopen a blocked tab when the user asks

## Data Storage

BadAds stores its settings locally in your browser using `chrome.storage.local`. Per-tab counts are kept in `chrome.storage.session`, which the browser clears when it closes.

This local data may include:

- protection on/off state
- blocked popup count
- allowlist entries
- per-site block counts (the site that opened the blocked popup)
- theme and notice preferences

BadAds does not keep a history of blocked addresses. The address of a blocked tab is held in memory for one minute so the notice's Open button can reopen it, then discarded.

This data stays on your device unless you choose to export or share it yourself.

## What BadAds Does Not Do

BadAds does not:

- sell user data
- send browsing data to remote servers controlled by the developer
- collect personal information for advertising or profiling
- use remote code to change extension behavior at runtime
- sync extension data to external databases or analytics services

## Third-Party Services

BadAds does not use third-party analytics, advertising SDKs, or remote tracking services inside the extension.

## Permissions

BadAds uses the following Chrome permissions only for its stated purpose:

- `tabs`
  Used to identify popup opener relationships, read the active tab's site for the "Trust this site" button, close blocked tabs, return a hijacked tab to its previous page, and reopen a blocked tab when the user asks.

- `storage`
  Used to store local settings, counters, and trusted sites.

- `webNavigation`
  Used to detect new navigation targets created by pages so the extension can evaluate popup and new-tab behavior.

Host access (content scripts on all sites, in all frames) is used only to detect popup attempts, distinguish real user clicks from scripted ones, and show the in-page notice. Only the clicked link's address and visibility are checked; page content is never stored or transmitted.

## User Control

You control the data BadAds stores locally.

You can:

- pause or resume protection
- add or remove sites from the allowlist
- reset the blocked counter
- turn the in-page notice off
- remove the extension at any time, which also removes its local storage from your browser

## Children’s Privacy

BadAds is not directed to children and does not knowingly collect personal information from children.

## Changes to This Policy

This privacy policy may be updated if the extension’s behavior changes. Any updates will be reflected by revising the date at the top of this page.

## Contact

If you publish BadAds and want users to contact you about privacy questions, add your preferred contact email or support page here before linking this policy publicly.
