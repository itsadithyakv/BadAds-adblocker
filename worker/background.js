/*
 * BadAds service worker (Chrome/Edge/Brave/Opera) or event page (Firefox).
 *
 * Wiring only: every block/allow decision lives in policy.js so it can be
 * unit-tested. This file tracks per-tab signals (user gestures, clicked links,
 * script popup attempts) and follows each new popup through its redirects.
 */
if (typeof importScripts === "function" && !self.BadAdsPolicy) {
    importScripts("policy.js");
}

const Policy = self.BadAdsPolicy;

const TIMING = {
    gesture: 5000, // Chrome's transient user activation lasts ~5s
    linkClick: 4000, // clicked link -> new tab must appear within this window
    scriptAttempt: 1500, // window.open() hook -> tab creation correlation
    popupWatch: 10000, // follow a new popup's redirects for this long
    tabUnder: 3000, // opener navigating away right after spawning a tab
    formSubmit: 3000,
    reopenable: 60000 // "Open anyway" works for blocks this recent
};

const REPEAT_OFFENDER_BLOCKS = 3;
const MAX_SITE_COUNTS = 300;

const DEFAULT_STATE = {
    enabled: true,
    blockedCount: 0,
    whitelist: [],
    siteCounts: {},
    notices: true,
    theme: "light"
};
const OBSOLETE_KEYS = ["logs", "dailyCounts"]; // v1.4/1.5 dashboard data

// ---------------------------------------------------------------------------
// In-memory signal state. All windows are a few seconds long, well inside the
// ~30s a service worker stays alive after its last event.
// ---------------------------------------------------------------------------
const interactions = new Map(); // tabId -> timestamp of last trusted gesture
const linkClicks = new Map(); // tabId -> [{ url, at, newContext, suspicious }]
const scriptAttempts = new Map(); // tabId -> [{ at, targetUrl, kind }]
const formSubmits = new Map(); // tabId -> timestamp
const watchedPopups = new Map(); // popup tabId -> chain state
const recentSpawns = new Map(); // opener tabId -> { at, sourceUrl }
const reopenable = new Map(); // opener tabId -> [{ url, at }]
const closedTabs = new Set();

const settings = { enabled: true, whitelist: [], notices: true, siteCounts: {} };

// Runs on every worker start (Chrome restarts it after ~30s idle). Only keys
// that are missing or corrupt are written: writing the whole snapshot back
// would clobber anything the popup saved between our get() and set().
const ready = chrome.storage.local.get(Object.keys(DEFAULT_STATE)).then((current) => {
    const repairs = {};
    for (const [key, fallback] of Object.entries(DEFAULT_STATE)) {
        const value = current[key];
        const valid = Array.isArray(fallback)
            ? Array.isArray(value)
            : typeof fallback === "object"
              ? value && typeof value === "object" && !Array.isArray(value)
              : typeof value === typeof fallback;
        if (!valid) repairs[key] = fallback;
    }
    const state = { ...current, ...repairs };
    applySettings(state);
    refreshIcon(settings.enabled);
    chrome.storage.local.remove(OBSOLETE_KEYS).catch(() => {});
    return Object.keys(repairs).length ? chrome.storage.local.set(repairs) : undefined;
});

function applySettings(state) {
    if ("enabled" in state) settings.enabled = state.enabled !== false;
    if ("whitelist" in state) settings.whitelist = Array.isArray(state.whitelist) ? state.whitelist : [];
    if ("notices" in state) settings.notices = state.notices !== false;
    if ("siteCounts" in state) settings.siteCounts = state.siteCounts || {};
}

chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const next = {};
    for (const [key, change] of Object.entries(changes)) next[key] = change.newValue;
    applySettings(next);
    if ("enabled" in next) refreshIcon(settings.enabled);
});

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const now = () => Date.now();

function getTab(tabId) {
    return chrome.tabs.get(tabId).catch(() => null);
}

function pushRecent(map, tabId, item, windowMs, max = 8) {
    const cutoff = now() - windowMs;
    const list = (map.get(tabId) || []).filter((entry) => entry.at >= cutoff);
    list.push(item);
    map.set(tabId, list.slice(-max));
}

function hadRecentInteraction(tabId) {
    return now() - (interactions.get(tabId) || 0) <= TIMING.gesture;
}

function takeLinkMatch(tabId, url) {
    if (Policy.isBlankUrl(url)) return null;
    const cutoff = now() - TIMING.linkClick;
    const list = (linkClicks.get(tabId) || []).filter((entry) => entry.at >= cutoff);
    const index = list.findIndex((entry) => Policy.urlsMatch(entry.url, url));
    if (index === -1) return null;
    const [match] = list.splice(index, 1);
    linkClicks.set(tabId, list);
    return match;
}

function matchingAttempts(tabId, url, aroundTime = now()) {
    return (scriptAttempts.get(tabId) || []).filter((attempt) => {
        if (Math.abs(aroundTime - attempt.at) > TIMING.scriptAttempt) return false;
        if (Policy.isBlankUrl(attempt.targetUrl) || Policy.isBlankUrl(url)) return true;
        return Policy.rootOf(attempt.targetUrl) === Policy.rootOf(url);
    });
}

function isRepeatOffender(sourceUrl) {
    const root = Policy.rootOf(sourceUrl);
    return Boolean(root) && (settings.siteCounts[root] || 0) >= REPEAT_OFFENDER_BLOCKS;
}

function isTopFrame(details) {
    if (details.frameId !== 0) return false;
    // Ignore prerendered / back-forward-cached documents (Chrome 106+).
    return !details.documentLifecycle || details.documentLifecycle === "active";
}

// ---------------------------------------------------------------------------
// Per-tab counters (badge). Kept in storage.session so they survive the
// worker being restarted while the page stays open.
// ---------------------------------------------------------------------------
const tabCountsKey = (tabId) => `tab:${tabId}`;

async function bumpTabCount(tabId, root) {
    if (typeof tabId !== "number" || tabId < 0 || !chrome.storage.session) return;
    const key = tabCountsKey(tabId);
    const stored = (await chrome.storage.session.get(key))[key];
    const count = stored && stored.root === root ? stored.count + 1 : 1;
    await chrome.storage.session.set({ [key]: { root, count } });
    setTabBadge(tabId, count);
}

async function resetTabCount(tabId) {
    if (!chrome.storage.session) return;
    await chrome.storage.session.remove(tabCountsKey(tabId));
    setTabBadge(tabId, 0);
}

function setTabBadge(tabId, count) {
    const text = count > 0 ? (count > 99 ? "99+" : String(count)) : "";
    chrome.action.setBadgeText({ tabId, text }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Recording blocks. Writes are chained so concurrent blocks never lose counts.
// ---------------------------------------------------------------------------
let writeChain = Promise.resolve();

function recordBlocked({ sourceTabId, sourceUrl, url, reason, notify = true }) {
    const source = Policy.rootOf(sourceUrl) || "";

    writeChain = writeChain
        .then(async () => {
            const data = await chrome.storage.local.get(["blockedCount", "siteCounts"]);
            let siteCounts = { ...(data.siteCounts || {}) };
            if (source) {
                siteCounts[source] = (siteCounts[source] || 0) + 1;
                const entries = Object.entries(siteCounts);
                if (entries.length > MAX_SITE_COUNTS) {
                    siteCounts = Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, MAX_SITE_COUNTS));
                }
            }
            settings.siteCounts = siteCounts;
            await chrome.storage.local.set({ blockedCount: (data.blockedCount || 0) + 1, siteCounts });
            await bumpTabCount(sourceTabId, source);
        })
        .catch(() => {});

    if (url && typeof sourceTabId === "number" && sourceTabId >= 0) {
        pushRecent(reopenable, sourceTabId, { url, at: now() }, TIMING.reopenable, 10);
        // Forget the address once "Open" can no longer use it.
        setTimeout(() => {
            const left = (reopenable.get(sourceTabId) || []).filter((item) => now() - item.at < TIMING.reopenable);
            if (left.length) reopenable.set(sourceTabId, left);
            else reopenable.delete(sourceTabId);
        }, TIMING.reopenable + 50);
        if (notify && settings.notices) {
            chrome.tabs
                .sendMessage(sourceTabId, { type: "BADADS_BLOCKED", url, reason }, { frameId: 0 })
                .catch(() => {});
        }
    }
}

function closePopup(entry, url, reason) {
    const tabId = entry.tabId;
    watchedPopups.delete(tabId);
    if (closedTabs.has(tabId)) return;
    closedTabs.add(tabId);

    // Chrome can refuse to remove a tab that is still being created
    // ("Tabs cannot be edited right now"), so retry briefly before giving up.
    const attempt = (triesLeft) =>
        chrome.tabs
            .remove(tabId)
            .then(() => recordBlocked({ sourceTabId: entry.sourceTabId, sourceUrl: entry.sourceUrl, url, reason }))
            .catch(async (error) => {
                const gone = /no tab with id/i.test(String(error?.message));
                if (gone || triesLeft <= 0) {
                    closedTabs.delete(tabId);
                    return;
                }
                await new Promise((resolve) => setTimeout(resolve, 120));
                return attempt(triesLeft - 1);
            });
    attempt(4);
}

function revertTab(tabId, fromUrl, url, reason) {
    recentSpawns.delete(tabId);
    chrome.tabs
        .goBack(tabId)
        .catch(() => chrome.tabs.update(tabId, { url: fromUrl }))
        .then(() => recordBlocked({ sourceTabId: tabId, sourceUrl: fromUrl, url, reason, notify: false }))
        .catch(() => {});
}

// ---------------------------------------------------------------------------
// Popup chain evaluation
// ---------------------------------------------------------------------------
function decide(entry, url) {
    if (entry.pending || closedTabs.has(entry.tabId)) return;
    const phase = entry.openDecided ? "redirect" : "open";

    const result = Policy.evaluatePopup({
        targetUrl: url,
        sourceUrl: entry.sourceUrl,
        allowlist: settings.whitelist,
        recentInteraction: entry.recentInteraction,
        scriptInitiated: entry.scriptInitiated,
        popunder: entry.popunder,
        repeatOffender: entry.repeatOffender,
        link: phase === "open" ? entry.link : null,
        phase,
        chainTrusted: entry.chainTrusted,
        allowedRoots: [...entry.allowedRoots]
    });

    if (result.defer) return; // about:blank — wait for the real destination
    if (result.block) {
        closePopup(entry, url, result.reason);
        return;
    }

    entry.openDecided = true;
    if (result.trusted) entry.chainTrusted = true;
    const root = Policy.rootOf(url);
    if (root) entry.allowedRoots.add(root);
}

function onPopupNavigation(tabId, url) {
    const entry = watchedPopups.get(tabId);
    if (!entry) return false;
    if (now() - entry.createdAt > TIMING.popupWatch) {
        watchedPopups.delete(tabId);
        return false;
    }
    if (!url || url === entry.lastUrl) return true;
    entry.lastUrl = url;

    if (entry.pending || !settings.enabled) return true;
    const root = Policy.rootOf(url);
    if (entry.openDecided && root && entry.allowedRoots.has(root)) return true;
    decide(entry, url);
    return true;
}

function applyAttempts(entry, attempts) {
    if (!attempts.length) return false;
    let changed = false;
    if (!entry.scriptInitiated) {
        entry.scriptInitiated = true;
        changed = true;
    }
    if (!entry.popunder && attempts.some((a) => a.kind === "popunder")) {
        entry.popunder = true;
        changed = true;
    }
    return changed;
}

chrome.webNavigation.onCreatedNavigationTarget.addListener((details) => {
    if (details.sourceTabId < 0) return;

    // Register synchronously: the popup's own navigation events can arrive
    // while we are still awaiting the opener tab below.
    const createdAt = now();
    const initialUrl = details.url || "";
    const entry = {
        tabId: details.tabId,
        sourceTabId: details.sourceTabId,
        sourceUrl: "",
        createdAt,
        lastUrl: initialUrl,
        pending: true,
        link: takeLinkMatch(details.sourceTabId, initialUrl),
        scriptInitiated: false,
        popunder: false,
        repeatOffender: false,
        recentInteraction: hadRecentInteraction(details.sourceTabId),
        chainTrusted: false,
        openDecided: false,
        allowedRoots: new Set()
    };
    applyAttempts(entry, matchingAttempts(details.sourceTabId, initialUrl, createdAt));
    watchedPopups.set(details.tabId, entry);

    Promise.all([ready, getTab(details.sourceTabId)]).then(([, sourceTab]) => {
        const sourceUrl = sourceTab?.url || sourceTab?.pendingUrl || "";
        // Popups from extension pages, chrome:// pages, PDFs and file:// are the user's own.
        if (!settings.enabled || !Policy.isWebUrl(sourceUrl) || watchedPopups.get(details.tabId) !== entry) {
            watchedPopups.delete(details.tabId);
            return;
        }

        entry.pending = false;
        entry.sourceUrl = sourceUrl;
        entry.repeatOffender = isRepeatOffender(sourceUrl);
        entry.allowedRoots.add(Policy.rootOf(sourceUrl));
        if (!entry.link && entry.lastUrl !== initialUrl) {
            entry.link = takeLinkMatch(details.sourceTabId, entry.lastUrl);
        }
        recentSpawns.set(details.sourceTabId, { at: createdAt, sourceUrl });
        decide(entry, entry.lastUrl);
    });
});

chrome.webNavigation.onBeforeNavigate.addListener((details) => {
    if (!isTopFrame(details)) return;
    onPopupNavigation(details.tabId, details.url);
});

chrome.webNavigation.onCommitted.addListener(async (details) => {
    if (!isTopFrame(details)) return;
    await ready;

    // Server-side redirects only surface here, with the final URL.
    if (onPopupNavigation(details.tabId, details.url)) return;

    // New site in this tab: its badge count starts over.
    if (chrome.storage.session) {
        const key = tabCountsKey(details.tabId);
        const stored = (await chrome.storage.session.get(key))[key];
        if (stored && stored.root !== Policy.rootOf(details.url)) resetTabCount(details.tabId);
    }

    if (!settings.enabled) return;

    const transitionType = details.transitionType || "link";
    const qualifiers = details.transitionQualifiers || [];
    const recentLink = (linkClicks.get(details.tabId) || []).some(
        (click) => now() - click.at <= TIMING.linkClick && Policy.urlsMatch(click.url, details.url)
    );
    const recentForm = now() - (formSubmits.get(details.tabId) || 0) <= TIMING.formSubmit;

    // Tab-under: this tab just opened a popup and is now being sent elsewhere.
    const spawn = recentSpawns.get(details.tabId);
    if (spawn && now() - spawn.at <= TIMING.tabUnder) {
        const result = Policy.evaluateTabUnder({
            fromUrl: spawn.sourceUrl,
            toUrl: details.url,
            allowlist: settings.whitelist,
            linkClicked: recentLink || recentForm,
            transitionType,
            qualifiers
        });
        if (result.block) {
            revertTab(details.tabId, spawn.sourceUrl, details.url, result.reason);
            return;
        }
    }

    // Same-tab hijack straight to a known ad network (no new tab involved).
    const host = Policy.getHost(details.url);
    if (
        host &&
        Policy.isAdNetworkHost(host) &&
        !recentLink &&
        !recentForm &&
        transitionType === "link" &&
        qualifiers.includes("client_redirect") &&
        !Policy.isAllowlisted(host, settings.whitelist)
    ) {
        chrome.tabs
            .goBack(details.tabId)
            .then(() =>
                recordBlocked({ sourceTabId: details.tabId, sourceUrl: "", url: details.url, reason: "redirect-ad-network", notify: false })
            )
            .catch(() => {});
    }
});

// ---------------------------------------------------------------------------
// Messages from content scripts
// ---------------------------------------------------------------------------
function handleScriptAttempt(message, sender) {
    const tabId = sender.tab.id;
    // Resolve relative URLs against the frame that called window.open().
    const base = sender.url || sender.tab.url || undefined;
    const parsed = Policy.parseUrl(message.targetUrl, base);
    const attempt = { at: now(), targetUrl: parsed ? parsed.href : "", kind: String(message.kind || "") };
    pushRecent(scriptAttempts, tabId, attempt, TIMING.scriptAttempt * 2);

    // The popup tab may have been created before this message arrived.
    for (const entry of watchedPopups.values()) {
        if (entry.sourceTabId !== tabId || entry.link) continue;
        if (Math.abs(entry.createdAt - attempt.at) > TIMING.scriptAttempt) continue;
        if (!applyAttempts(entry, matchingAttempts(tabId, entry.lastUrl, entry.createdAt))) continue;
        entry.openDecided = false;
        decide(entry, entry.lastUrl);
    }
}

function reopenBlocked(message, sender) {
    const tabId = sender.tab.id;
    const list = reopenable.get(tabId) || [];
    const index = list.findIndex((item) => item.url === message.url && now() - item.at <= TIMING.reopenable);
    // Only URLs BadAds itself just blocked in this tab can be reopened.
    if (index === -1) return;
    list.splice(index, 1);
    chrome.tabs.create({ url: message.url, openerTabId: tabId, index: sender.tab.index + 1 }).catch(() => {});
}

chrome.runtime.onMessage.addListener((message, sender) => {
    const tabId = sender?.tab?.id;
    if (typeof tabId !== "number" || tabId < 0 || !message) return;

    switch (message.type) {
        case "USER_INTERACTION": {
            interactions.set(tabId, now());
            // The user is engaging with a popup they kept: stop policing its navigations.
            const watched = watchedPopups.get(tabId);
            if (watched?.openDecided) watchedPopups.delete(tabId);
            break;
        }
        case "LINK_CLICK":
            interactions.set(tabId, now());
            if (Policy.isWebUrl(message.targetUrl)) {
                pushRecent(
                    linkClicks,
                    tabId,
                    {
                        url: message.targetUrl,
                        at: now(),
                        newContext: Boolean(message.newContext),
                        suspicious: Boolean(message.suspicious)
                    },
                    TIMING.linkClick
                );
            }
            break;
        case "FORM_SUBMIT":
            formSubmits.set(tabId, now());
            break;
        case "SCRIPT_POPUP_ATTEMPT":
            if (settings.enabled) handleScriptAttempt(message, sender);
            break;
        case "OPEN_BLOCKED":
            reopenBlocked(message, sender);
            break;
        default:
            break;
    }
});

// ---------------------------------------------------------------------------
// Toolbar + keyboard shortcut
// ---------------------------------------------------------------------------
function refreshIcon(enabled) {
    const state = enabled ? "On" : "Off";
    chrome.action
        .setIcon({
            path: {
                16: `/icons/logo${state}16.png`,
                32: `/icons/logo${state}32.png`,
                48: `/icons/logo${state}48.png`,
                128: `/icons/logo${state}128.png`
            }
        })
        .catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: "#ff6600" });
    if (typeof chrome.action.setBadgeTextColor === "function") {
        chrome.action.setBadgeTextColor({ color: "#ffffff" });
    }
    chrome.action.setTitle({ title: enabled ? "BadAds: protected" : "BadAds: paused" });
}

if (chrome.commands?.onCommand) {
    chrome.commands.onCommand.addListener(async (command) => {
        if (command !== "toggle-protection") return;
        const { enabled } = await chrome.storage.local.get("enabled");
        await chrome.storage.local.set({ enabled: enabled === false });
    });
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------
chrome.tabs.onRemoved.addListener((tabId) => {
    for (const map of [interactions, linkClicks, scriptAttempts, formSubmits, watchedPopups, recentSpawns, reopenable]) {
        map.delete(tabId);
    }
    chrome.storage.session?.remove(tabCountsKey(tabId)).catch(() => {});
    setTimeout(() => closedTabs.delete(tabId), 5000);
});

// Prerender / instant-search swaps replace tab ids.
chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
    for (const map of [interactions, linkClicks, scriptAttempts, formSubmits, recentSpawns, reopenable]) {
        if (map.has(removedTabId)) {
            map.set(addedTabId, map.get(removedTabId));
            map.delete(removedTabId);
        }
    }
});
