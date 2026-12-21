/*
 * BadAds policy: pure decision logic.
 *
 * No chrome.* APIs in this file — it is loaded by the service worker via
 * importScripts() and by tests/policy.test.js under Node, so every rule here
 * can be unit-tested without a browser.
 */
(function (global) {
    "use strict";

    // ---------------------------------------------------------------------
    // Domain knowledge
    // ---------------------------------------------------------------------

    // Known ad / popunder / ad-gated-link networks. Matched as host suffixes.
    const AD_NETWORK_DOMAINS = [
        "doubleclick.net",
        "googlesyndication.com",
        "googleadservices.com",
        "adservice.google.com",
        "adnxs.com",
        "adsrvr.org",
        "popads.net",
        "popcash.net",
        "propellerads.com",
        "propellerclick.com",
        "clickadu.com",
        "adsterra.com",
        "adsterratech.com",
        "exoclick.com",
        "exosrv.com",
        "juicyads.com",
        "trafficjunky.net",
        "trafficstars.com",
        "hilltopads.net",
        "monetag.com",
        "onclickads.net",
        "onclickalgo.com",
        "a-ads.com",
        "adcash.com",
        "ad-maven.com",
        "admaven.com",
        "adskeeper.com",
        "mgid.com",
        "revcontent.com",
        "zeropark.com",
        "galaksion.com",
        "clickaine.com",
        "richpush.co",
        "pushground.com",
        "evadav.com",
        "adf.ly",
        "shorte.st",
        "ouo.io",
        "bc.vc",
        "taboola.com",
        "outbrain.com",
        "adroll.com",
        "criteo.com",
        "smartadserver.com",
        "pubmatic.com",
        "rubiconproject.com",
        "openx.net"
    ];

    // Host labels that only ad infrastructure uses ("ads.", "popunder-", ...).
    const AD_HOST_LABEL_RE =
        /(^|[.-])(adserver|adservice|adsystem|adclick|popunder|popads?|clickserve|adtrack)([.-]|$)/i;

    // URL fragments typical of popunder / zone-based ad links.
    const AD_URL_RE =
        /\/(afu|popunder|pop)\.php|[?&](zoneid|zone_id|campaignid|campaign_id|clickid|click_id|subid|sub_id|placementid|bannerid)=/i;

    const TRUSTED_AUTH_HOSTS = [
        "accounts.google.com",
        "login.microsoftonline.com",
        "login.live.com",
        "appleid.apple.com",
        "github.com",
        "auth0.com",
        "okta.com",
        "id.twitch.tv",
        "accounts.spotify.com",
        "login.yahoo.com",
        "discord.com"
    ];

    const TRUSTED_PAYMENT_HOSTS = [
        "checkout.stripe.com",
        "buy.stripe.com",
        "js.stripe.com",
        "paypal.com",
        "pay.google.com",
        "secure.authorize.net",
        "checkout.razorpay.com",
        "api.razorpay.com",
        "checkout.shopifycs.com"
    ];

    const TRUSTED_SUPPORT_HOSTS = [
        "widget.intercom.io",
        "intercom.com",
        "static.zdassets.com",
        "zendesk.com",
        "client.crisp.chat",
        "crisp.chat"
    ];

    // Share dialogs: a site's "Share" button legitimately window.open()s these.
    const TRUSTED_SHARE_TARGETS = [
        { host: "twitter.com", paths: ["/intent/", "/share"] },
        { host: "x.com", paths: ["/intent/", "/share"] },
        { host: "facebook.com", paths: ["/sharer", "/dialog/share", "/dialog/feed"] },
        { host: "linkedin.com", paths: ["/sharing/", "/shareArticle"] },
        { host: "reddit.com", paths: ["/submit"] },
        { host: "pinterest.com", paths: ["/pin/create"] },
        { host: "api.whatsapp.com", paths: ["/send"] },
        { host: "wa.me", paths: ["/"] },
        { host: "t.me", paths: ["/share"] },
        { host: "telegram.me", paths: ["/share"] },
        { host: "tumblr.com", paths: ["/widgets/share", "/share"] }
    ];

    const PAYMENT_HINTS = ["checkout", "payment", "billing", "pay", "invoice", "session_id", "buy", "subscribe", "donate"];

    // Second-level labels used under ccTLDs (example.co.uk, example.com.au, ...).
    const SECOND_LEVEL_LABELS = new Set([
        "co", "com", "net", "org", "gov", "edu", "ac", "or", "ne", "go", "gob", "mil", "nic", "ltd", "plc", "sch"
    ]);

    // Hosting platforms where every subdomain is a different site/owner.
    const PRIVATE_SUFFIXES = [
        "github.io",
        "blogspot.com",
        "wordpress.com",
        "tumblr.com",
        "vercel.app",
        "netlify.app",
        "pages.dev",
        "workers.dev",
        "herokuapp.com",
        "web.app",
        "firebaseapp.com",
        "appspot.com",
        "azurewebsites.net",
        "cloudfront.net",
        "s3.amazonaws.com",
        "glitch.me",
        "onrender.com",
        "fly.dev",
        "surge.sh",
        "neocities.org"
    ];

    // Different registrable domains owned by the same organisation.
    const SITE_FAMILIES = [
        ["google", "youtube.com", "youtu.be", "gstatic.com", "googleusercontent.com", "withgoogle.com", "blogger.com", "gmail.com"],
        ["microsoft.com", "live.com", "office.com", "microsoftonline.com", "bing.com", "outlook.com", "sharepoint.com", "office365.com", "msn.com", "skype.com", "xbox.com", "azure.com", "windows.com"],
        ["facebook.com", "fb.com", "messenger.com", "instagram.com", "whatsapp.com", "meta.com", "threads.net"],
        ["twitter.com", "x.com", "t.co", "twimg.com"],
        ["amazon", "primevideo.com", "audible.com"],
        ["github.com", "githubusercontent.com", "githubassets.com"],
        ["reddit.com", "redd.it", "redditmedia.com"],
        ["apple.com", "icloud.com"],
        ["yahoo.com", "yimg.com"],
        ["wikipedia.org", "wikimedia.org", "wiktionary.org", "wikidata.org"]
    ];

    // Navigations the user started from browser UI: never treat as a tab-under.
    const USER_TRANSITIONS = new Set([
        "typed",
        "auto_bookmark",
        "generated",
        "keyword",
        "keyword_generated",
        "reload",
        "start_page",
        "form_submit",
        "manual_subframe"
    ]);

    // Allow reasons that mean "the user really chose this popup", so redirects
    // inside it are trusted too (e.g. a clicked t.co link bouncing to the article).
    const CHAIN_TRUSTED_REASONS = new Set([
        "allowlisted",
        "user-link",
        "trusted-auth",
        "oauth-flow",
        "trusted-payment",
        "trusted-support",
        "trusted-share"
    ]);

    // ---------------------------------------------------------------------
    // URL helpers
    // ---------------------------------------------------------------------

    function parseUrl(url, base) {
        if (!url) return null;
        try {
            const parsed = new URL(String(url), base || undefined);
            if (parsed.protocol === "blob:") {
                // blob:https://site.com/uuid -> judge by the creating origin.
                return new URL(parsed.pathname);
            }
            return parsed;
        } catch {
            return null;
        }
    }

    function isWebUrl(url) {
        const parsed = typeof url === "string" ? parseUrl(url) : url;
        return Boolean(parsed && (parsed.protocol === "http:" || parsed.protocol === "https:"));
    }

    function isBlankUrl(url) {
        if (!url) return true;
        const value = String(url).trim().toLowerCase();
        return value === "" || value.startsWith("about:");
    }

    function getHost(url) {
        const parsed = typeof url === "string" ? parseUrl(url) : url;
        if (!parsed || !isWebUrl(parsed)) return null;
        return parsed.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "") || null;
    }

    function isIpAddress(host) {
        return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":") || host.startsWith("[");
    }

    function getRootHost(host) {
        if (!host) return null;
        host = String(host).toLowerCase();
        if (isIpAddress(host)) return host;

        for (const suffix of PRIVATE_SUFFIXES) {
            if (host.endsWith(`.${suffix}`)) {
                const rest = host.slice(0, -(suffix.length + 1)).split(".");
                return `${rest[rest.length - 1]}.${suffix}`;
            }
        }

        const parts = host.split(".");
        if (parts.length <= 2) return host;

        const tld = parts[parts.length - 1];
        const second = parts[parts.length - 2];
        if (tld.length === 2 && SECOND_LEVEL_LABELS.has(second)) {
            return parts.slice(-3).join(".");
        }
        return parts.slice(-2).join(".");
    }

    function rootOf(url) {
        return getRootHost(getHost(url));
    }

    function familyOf(root) {
        if (!root) return null;
        const firstLabel = root.split(".")[0];
        for (let i = 0; i < SITE_FAMILIES.length; i += 1) {
            const family = SITE_FAMILIES[i];
            // Bare labels ("google", "amazon") match every country domain.
            if (family.includes(root) || family.includes(firstLabel)) return i;
        }
        return null;
    }

    function isSameSite(rootA, rootB) {
        if (!rootA || !rootB) return false;
        if (rootA === rootB) return true;
        const familyA = familyOf(rootA);
        return familyA !== null && familyA === familyOf(rootB);
    }

    function hostMatches(host, entry) {
        return host === entry || host.endsWith(`.${entry}`);
    }

    function hostInList(host, list) {
        return Boolean(host) && list.some((entry) => hostMatches(host, entry));
    }

    function normalizeSite(value) {
        let site = String(value || "").trim().toLowerCase();
        if (!site) return "";
        site = site.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
        site = site.split(/[/?#]/)[0];
        site = site.replace(/^.*@/, "");
        site = site.replace(/:\d+$/, "");
        site = site.replace(/^\*\./, "");
        site = site.replace(/^www\./, "");
        site = site.replace(/\.$/, "");
        return site;
    }

    function isValidSite(site) {
        if (!site || site.length > 253) return false;
        if (isIpAddress(site)) return true;
        if (site === "localhost") return true;
        return /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(site);
    }

    function isAllowlisted(host, allowlist) {
        if (!host || !Array.isArray(allowlist)) return false;
        return allowlist.some((entry) => {
            const site = normalizeSite(entry);
            return site && hostMatches(host, site);
        });
    }

    function stripHash(url) {
        const parsed = parseUrl(url);
        if (!parsed) return null;
        parsed.hash = "";
        return parsed.href;
    }

    // Does the URL a popup opened correspond to the link the user clicked?
    function urlsMatch(clickedUrl, openedUrl) {
        const a = parseUrl(clickedUrl);
        const b = parseUrl(openedUrl);
        if (!a || !b) return false;
        if (stripHash(a.href) === stripHash(b.href)) return true;
        return getHost(a) === getHost(b) && a.pathname === b.pathname;
    }

    // ---------------------------------------------------------------------
    // Signals
    // ---------------------------------------------------------------------

    function isAdNetworkHost(host) {
        return hostInList(host, AD_NETWORK_DOMAINS);
    }

    function looksLikeAdUrl(url) {
        const parsed = typeof url === "string" ? parseUrl(url) : url;
        if (!parsed) return false;
        const host = getHost(parsed) || "";
        return AD_HOST_LABEL_RE.test(host) || AD_URL_RE.test(`${parsed.pathname}${parsed.search}`);
    }

    function hasOAuthParams(parsed) {
        const params = parsed.searchParams;
        return params.has("client_id") && (params.has("redirect_uri") || params.has("response_type"));
    }

    function authLikePath(pathname) {
        return /oauth|authori[sz]e|\/auth|login|signin|sign-in|connect|openid|sso/i.test(pathname || "");
    }

    function isTrustedAuthTarget(parsed, host) {
        if (!hostInList(host, TRUSTED_AUTH_HOSTS)) return false;
        const path = parsed.pathname;

        if (host === "github.com") {
            return path.startsWith("/login") || path.startsWith("/sessions");
        }
        if (host === "discord.com") {
            return path.startsWith("/oauth2") || path.startsWith("/api/oauth2");
        }
        if (host === "accounts.google.com") {
            return (
                path.startsWith("/o/oauth2/") ||
                path.startsWith("/signin/") ||
                path.startsWith("/ServiceLogin") ||
                path.startsWith("/v3/signin") ||
                path.startsWith("/gsi/")
            );
        }
        if (host === "login.microsoftonline.com" || host === "login.live.com" || host === "appleid.apple.com") {
            return authLikePath(path) || hasOAuthParams(parsed);
        }
        return true;
    }

    function isTrustedPaymentTarget(parsed, host) {
        if (!hostInList(host, TRUSTED_PAYMENT_HOSTS)) return false;
        const haystack = `${host}${parsed.pathname}${parsed.search}`.toLowerCase();
        return PAYMENT_HINTS.some((hint) => haystack.includes(hint));
    }

    function isTrustedShareTarget(parsed, host) {
        return TRUSTED_SHARE_TARGETS.some(
            (rule) => hostMatches(host, rule.host) && rule.paths.some((path) => parsed.pathname.startsWith(path))
        );
    }

    // ---------------------------------------------------------------------
    // Decisions
    // ---------------------------------------------------------------------

    /**
     * Decide whether a popup / new tab should be closed.
     *
     * input.phase      "open" for the first real URL, "redirect" for later hops
     * input.link       { suspicious } when the URL matches a link the user really clicked
     * input.chainTrusted  true when an earlier hop of this popup was user-chosen
     * input.allowedRoots  roots already accepted earlier in this popup's chain
     * input.popunder   the opener re-focused itself / blurred the popup right after opening
     * input.repeatOffender  this source site has had several popups blocked before
     *
     * Returns { block, defer, reason, score, trusted }.
     */
    function evaluatePopup(input) {
        const {
            targetUrl,
            sourceUrl,
            allowlist = [],
            recentInteraction = false,
            scriptInitiated = false,
            link = null,
            phase = "open",
            chainTrusted = false,
            allowedRoots = [],
            popunder = false,
            repeatOffender = false
        } = input || {};

        if (isBlankUrl(targetUrl)) {
            // about:blank: the real destination comes later via document.write / location.
            return { block: false, defer: true, reason: "pending-blank" };
        }

        const target = parseUrl(targetUrl, sourceUrl);
        if (!target || !isWebUrl(target)) return { block: false, reason: "non-web-target" };
        if (!isWebUrl(sourceUrl)) return { block: false, reason: "non-web-source" };

        const targetHost = getHost(target);
        const sourceHost = getHost(sourceUrl);
        const targetRoot = getRootHost(targetHost);
        const sourceRoot = getRootHost(sourceHost);

        const allow = (reason) => ({ block: false, reason, trusted: CHAIN_TRUSTED_REASONS.has(reason), targetHost });
        const deny = (reason, score) => ({ block: true, reason, score, targetHost });

        if (isAllowlisted(sourceHost, allowlist) || isAllowlisted(targetHost, allowlist)) {
            return allow("allowlisted");
        }

        // Known ad networks are never allowed, even from a click: that is the
        // definition of a bad ad, and overlay links are made to look clickable.
        if (isAdNetworkHost(targetHost)) return deny("ad-network", 10);

        const sameSite =
            isSameSite(sourceRoot, targetRoot) || allowedRoots.some((root) => isSameSite(root, targetRoot));
        const adPattern = looksLikeAdUrl(target);
        const cleanLink = Boolean(link && !link.suspicious);

        if (isTrustedAuthTarget(target, targetHost) && (cleanLink || hasOAuthParams(target))) {
            return allow("trusted-auth");
        }
        if (hasOAuthParams(target) && authLikePath(target.pathname) && (recentInteraction || chainTrusted)) {
            return allow("oauth-flow");
        }
        if (isTrustedPaymentTarget(target, targetHost) && (recentInteraction || cleanLink)) {
            return allow("trusted-payment");
        }
        if (hostInList(targetHost, TRUSTED_SUPPORT_HOSTS) && cleanLink && !scriptInitiated) {
            return allow("trusted-support");
        }
        if (isTrustedShareTarget(target, targetHost) && recentInteraction) {
            return allow("trusted-share");
        }

        // A real, visible link the user clicked (middle-click, ctrl-click, target=_blank).
        if (cleanLink && recentInteraction && !popunder && !(adPattern && !sameSite)) {
            return allow("user-link");
        }

        // Redirect hops inside a popup the user deliberately opened.
        if (phase === "redirect" && chainTrusted && !adPattern && !popunder) {
            return allow("trusted-chain");
        }

        let score = 0;
        if (!sameSite) score += 3;
        if (!recentInteraction) score += 2;
        if (scriptInitiated) score += 2;
        if (adPattern) score += 3;
        if (link && link.suspicious) score += 3;
        // Hiding the new window behind the page is what popunder ads do; real sites don't.
        if (popunder) score += 3;
        // Sites that keep trying get less benefit of the doubt (same-site script popups).
        if (repeatOffender) score += 1;

        if (score < 3) return { ...allow(sameSite ? "same-site" : "low-risk"), score };

        let reason;
        if (link && link.suspicious) reason = "overlay-link";
        else if (popunder) reason = "popunder";
        else if (adPattern) reason = "ad-pattern";
        else if (!sameSite && phase === "redirect") reason = "redirect-cross-domain";
        else if (!sameSite) reason = scriptInitiated ? "script-cross-domain" : "cross-domain";
        else reason = repeatOffender && score === 3 ? "repeat-offender" : "automated-popup";

        return deny(reason, score);
    }

    /**
     * Tab-under: the page opens a copy of itself in a new tab and sends the
     * ORIGINAL tab to an ad. Called when a tab that just spawned a popup
     * commits a top-level navigation.
     */
    function evaluateTabUnder(input) {
        const { fromUrl, toUrl, allowlist = [], linkClicked = false, transitionType = "link", qualifiers = [] } =
            input || {};

        if (linkClicked) return { block: false, reason: "user-link" };
        if (USER_TRANSITIONS.has(transitionType)) return { block: false, reason: "user-transition" };
        if (qualifiers.includes("forward_back") || qualifiers.includes("from_address_bar")) {
            return { block: false, reason: "user-transition" };
        }
        if (!isWebUrl(fromUrl) || !isWebUrl(toUrl)) return { block: false, reason: "non-web" };

        const fromHost = getHost(fromUrl);
        const toHost = getHost(toUrl);
        if (isAllowlisted(fromHost, allowlist) || isAllowlisted(toHost, allowlist)) {
            return { block: false, reason: "allowlisted" };
        }
        if (isSameSite(getRootHost(fromHost), getRootHost(toHost))) return { block: false, reason: "same-site" };

        const target = parseUrl(toUrl);
        if (isTrustedAuthTarget(target, toHost) || isTrustedPaymentTarget(target, toHost)) {
            return { block: false, reason: "trusted" };
        }
        if (hasOAuthParams(target) && authLikePath(target.pathname)) return { block: false, reason: "oauth-flow" };

        return { block: true, reason: isAdNetworkHost(toHost) ? "tab-under-ad-network" : "tab-under", targetHost: toHost };
    }

    global.BadAdsPolicy = {
        parseUrl,
        isWebUrl,
        isBlankUrl,
        getHost,
        getRootHost,
        rootOf,
        isSameSite,
        normalizeSite,
        isValidSite,
        isAllowlisted,
        urlsMatch,
        isAdNetworkHost,
        looksLikeAdUrl,
        evaluatePopup,
        evaluateTabUnder
    };
})(typeof self !== "undefined" ? self : globalThis);
