// Run with: node --test tests/
// Scenario tests for worker/policy.js, written as "what a real page does" cases.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = { URL, globalThis: {} };
context.self = context;
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "worker", "policy.js"), "utf8"), context);
const P = context.BadAdsPolicy;

const popup = (overrides) =>
    P.evaluatePopup({
        sourceUrl: "https://streamsite.to/watch/123",
        recentInteraction: true,
        ...overrides
    });

test("root domains", () => {
    assert.equal(P.getRootHost("a.b.example.co.uk"), "example.co.uk");
    assert.equal(P.getRootHost("shop.example.com.br"), "example.com.br");
    assert.equal(P.getRootHost("alice.github.io"), "alice.github.io");
    assert.equal(P.getRootHost("x.y.vercel.app"), "y.vercel.app");
    assert.equal(P.getRootHost("example.io"), "example.io");
    assert.equal(P.getRootHost("192.168.1.10"), "192.168.1.10");
    assert.ok(P.isSameSite("youtube.com", "google.com"));
    assert.ok(P.isSameSite("google.co.in", "google.com"));
    assert.ok(!P.isSameSite("alice.github.io", "bob.github.io"));
});

test("allowlist input normalisation", () => {
    assert.equal(P.normalizeSite("https://www.Example.com:8080/path?q=1"), "example.com");
    assert.equal(P.normalizeSite("*.example.com"), "example.com");
    assert.ok(P.isValidSite("sub.example.co.uk"));
    assert.ok(!P.isValidSite("hello world"));
    assert.ok(!P.isValidSite("newtab"));
    assert.ok(P.isAllowlisted("m.example.com", ["example.com"]));
    assert.ok(!P.isAllowlisted("notexample.com", ["example.com"]));
});

// ---------------------------------------------------------------- bad ads
test("click-hijack popup to another domain is blocked", () => {
    const r = popup({ targetUrl: "https://win-prize-now.xyz/lp", scriptInitiated: true });
    assert.equal(r.block, true);
    assert.equal(r.reason, "script-cross-domain");
});

test("known ad network is blocked even when it looks like a clicked link", () => {
    const r = popup({ targetUrl: "https://www.popads.net/x", link: { suspicious: false } });
    assert.equal(r.block, true);
    assert.equal(r.reason, "ad-network");
});

test("invisible overlay link is blocked", () => {
    const r = popup({ targetUrl: "https://casino.example/", link: { suspicious: true } });
    assert.equal(r.block, true);
    assert.equal(r.reason, "overlay-link");
});

test("same-site popup that redirects to an ad is caught on the redirect hop", () => {
    const first = popup({ targetUrl: "https://streamsite.to/go?id=9", scriptInitiated: true });
    assert.equal(first.block, false);
    const hop = popup({
        targetUrl: "https://dating-offer.top/",
        phase: "redirect",
        scriptInitiated: true,
        allowedRoots: ["streamsite.to"]
    });
    assert.equal(hop.block, true);
    assert.equal(hop.reason, "redirect-cross-domain");
});

test("about:blank popup is deferred, not allowed", () => {
    const r = popup({ targetUrl: "about:blank", scriptInitiated: true });
    assert.equal(r.defer, true);
    assert.equal(r.block, false);
});

test("same-site popup with no click and a script is blocked", () => {
    const r = popup({ targetUrl: "https://streamsite.to/promo", recentInteraction: false, scriptInitiated: true });
    assert.equal(r.block, true);
});

test("zone-id ad links on the same site are blocked when script-opened", () => {
    const r = popup({ targetUrl: "https://streamsite.to/afu.php?zoneid=12345", scriptInitiated: true });
    assert.equal(r.block, true);
    assert.equal(r.reason, "ad-pattern");
});

test("tab-under is reverted", () => {
    const r = P.evaluateTabUnder({ fromUrl: "https://streamsite.to/watch/1", toUrl: "https://ad-landing.icu/" });
    assert.equal(r.block, true);
});

// ---------------------------------------------------------------- normal use
test("middle/ctrl-clicked real link to another site is allowed", () => {
    const r = P.evaluatePopup({
        sourceUrl: "https://news.ycombinator.com/",
        targetUrl: "https://en.wikipedia.org/wiki/Ad_blocking",
        recentInteraction: true,
        link: { suspicious: false }
    });
    assert.equal(r.block, false);
    assert.equal(r.reason, "user-link");
    assert.equal(r.trusted, true);
});

test("redirects inside a popup the user chose are trusted (t.co -> article)", () => {
    const r = P.evaluatePopup({
        sourceUrl: "https://x.com/home",
        targetUrl: "https://www.bbc.com/news/1",
        phase: "redirect",
        chainTrusted: true,
        allowedRoots: ["x.com", "t.co"]
    });
    assert.equal(r.block, false);
});

test("Sign in with Google popup via the site's own /auth route is allowed", () => {
    const first = P.evaluatePopup({
        sourceUrl: "https://app.example.com/login",
        targetUrl: "https://app.example.com/auth/google",
        recentInteraction: true,
        scriptInitiated: true
    });
    assert.equal(first.block, false);
    const hop = P.evaluatePopup({
        sourceUrl: "https://app.example.com/login",
        targetUrl:
            "https://accounts.google.com/o/oauth2/v2/auth?client_id=abc&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcb&response_type=code",
        recentInteraction: true,
        scriptInitiated: true,
        phase: "redirect",
        allowedRoots: ["example.com"]
    });
    assert.equal(hop.block, false);
    assert.equal(hop.reason, "trusted-auth");
});

test("generic OAuth provider popup on click is allowed", () => {
    const r = P.evaluatePopup({
        sourceUrl: "https://tool.dev/",
        targetUrl: "https://gitlab.com/oauth/authorize?client_id=1&redirect_uri=https%3A%2F%2Ftool.dev%2Fcb&response_type=code",
        recentInteraction: true,
        scriptInitiated: true
    });
    assert.equal(r.block, false);
    assert.equal(r.reason, "oauth-flow");
});

test("share button popup is allowed, but not without a click", () => {
    const base = { sourceUrl: "https://blog.example/post", targetUrl: "https://twitter.com/intent/tweet?text=hi", scriptInitiated: true };
    assert.equal(P.evaluatePopup({ ...base, recentInteraction: true }).block, false);
    assert.equal(P.evaluatePopup({ ...base, recentInteraction: false }).block, true);
});

test("Stripe checkout popup after click is allowed", () => {
    const r = P.evaluatePopup({
        sourceUrl: "https://shop.example/cart",
        targetUrl: "https://checkout.stripe.com/c/pay/cs_test_123",
        recentInteraction: true,
        scriptInitiated: true
    });
    assert.equal(r.block, false);
});

test("allowlisted source site: allowlist wins", () => {
    const r = popup({ targetUrl: "https://random.example/", allowlist: ["streamsite.to"], scriptInitiated: true });
    assert.equal(r.block, false);
    assert.equal(r.reason, "allowlisted");
});

test("popups from browser/extension pages are never touched", () => {
    const r = P.evaluatePopup({ sourceUrl: "chrome-extension://abc/ui/dashboard.html", targetUrl: "https://x.example/" });
    assert.equal(r.block, false);
});

test("same-site script popup after a click is allowed (e.g. 'open in new window')", () => {
    const r = P.evaluatePopup({
        sourceUrl: "https://docs.example.com/a",
        targetUrl: "https://docs.example.com/b",
        recentInteraction: true,
        scriptInitiated: true
    });
    assert.equal(r.block, false);
});

test("tab-under rules leave user navigations alone", () => {
    const base = { fromUrl: "https://site.example/", toUrl: "https://other.example/" };
    assert.equal(P.evaluateTabUnder({ ...base, linkClicked: true }).block, false);
    assert.equal(P.evaluateTabUnder({ ...base, transitionType: "typed" }).block, false);
    assert.equal(P.evaluateTabUnder({ ...base, transitionType: "form_submit" }).block, false);
    assert.equal(P.evaluateTabUnder({ ...base, qualifiers: ["forward_back"] }).block, false);
    assert.equal(
        P.evaluateTabUnder({ fromUrl: "https://shop.example/", toUrl: "https://checkout.stripe.com/c/pay/x" }).block,
        false
    );
});

test("popunder (opener refocuses itself) is blocked even on the same site", () => {
    const r = P.evaluatePopup({
        sourceUrl: "https://streamsite.to/watch",
        targetUrl: "https://streamsite.to/promo",
        recentInteraction: true,
        scriptInitiated: true,
        popunder: true
    });
    assert.equal(r.block, true);
    assert.equal(r.reason, "popunder");
});

test("repeat-offender site loses same-site script popups, keeps real links", () => {
    const base = { sourceUrl: "https://streamsite.to/watch", recentInteraction: true, repeatOffender: true };
    const script = P.evaluatePopup({ ...base, targetUrl: "https://streamsite.to/promo", scriptInitiated: true });
    assert.equal(script.block, true);
    assert.equal(script.reason, "repeat-offender");
    const link = P.evaluatePopup({ ...base, targetUrl: "https://en.wikipedia.org/wiki/X", link: { suspicious: false } });
    assert.equal(link.block, false);
});

test("a normal site is not treated as a repeat offender", () => {
    const r = P.evaluatePopup({
        sourceUrl: "https://docs.example.com/a",
        targetUrl: "https://docs.example.com/b",
        recentInteraction: true,
        scriptInitiated: true
    });
    assert.equal(r.block, false);
});
