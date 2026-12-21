// Builds BadAds image assets with headless Chrome.
//
//   npm i --no-save puppeteer        (once)
//   node tools/build-assets.js icons  -> icons/logo{On,Off}{16,32,48,128}.png + 512px masters
//   node tools/build-assets.js shots  -> store/screenshots/*.png (1280x800)
//   node tools/build-assets.js promo  -> store/promo/{small-tile,marquee}.png (needs shots first)
//   node tools/build-assets.js        -> all of the above
//
// Screenshots load the real extension and seed SAMPLE data on .example domains.
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const http = require("node:http");
const puppeteer = require("puppeteer");

const ROOT = path.resolve(__dirname, "..");
const CAPTURES = path.join(__dirname, "captures");
const SHOT_DIR = path.join(ROOT, "store", "screenshots");
const SHOTS = ["01-hero", "02-notice", "03-trust", "04-pause", "05-dark"];
const PORT = 8766;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fileUrl = (p) => pathToFileURL(p).href;

async function buildIcons(browser) {
    const page = await browser.newPage();
    for (const state of ["on", "off"]) {
        const name = state === "on" ? "On" : "Off";
        for (const size of [16, 32, 48, 128, 512]) {
            await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
            await page.goto(`${fileUrl(path.join(__dirname, "icon.html"))}?size=${size}&state=${state}`);
            await page.evaluate(() => document.fonts.ready);
            const out = path.join(ROOT, "icons", size === 512 ? `logo${name}.png` : `logo${name}${size}.png`);
            await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
        }
    }
    await page.close();
    console.log("icons written");
}

function sampleState() {
    return {
        enabled: true,
        blockedCount: 65,
        whitelist: ["docs.example", "mail.example"],
        siteCounts: { "movies-stream.example": 23, "free-downloads.example": 14 },
        notices: true,
        theme: "light"
    };
}

async function buildShots(browser) {
    fs.mkdirSync(CAPTURES, { recursive: true });
    fs.mkdirSync(SHOT_DIR, { recursive: true });

    const swTarget = await browser.waitForTarget(
        (t) => t.type() === "service_worker" && t.url().endsWith("worker/background.js")
    );
    const extId = new URL(swTarget.url()).host;
    const sw = await swTarget.worker();
    await sleep(1000); // let the worker finish its startup storage check
    const seed = (extra = {}) => sw.evaluate((s) => chrome.storage.local.set(s), { ...sampleState(), ...extra });

    async function capturePopup(file, { theme = "light", trust = false, enabled = true, height = 600 } = {}) {
        await seed({ theme, enabled });
        const page = await browser.newPage();
        await page.setViewport({ width: 360, height, deviceScaleFactor: 2 });
        // Tab-opened popups have no "current site"; pretend the user is on a streaming page.
        await page.evaluateOnNewDocument((t) => {
            localStorage.setItem("badads-theme", t);
            const original = chrome.tabs.query.bind(chrome.tabs);
            chrome.tabs.query = async (info) =>
                info && info.active ? [{ url: "https://movies-stream.example/watch/4" }] : original(info);
        }, theme);
        await page.goto(`chrome-extension://${extId}/ui/options/options.html`);
        await page.waitForSelector("#siteActionBtn:not([disabled])");
        await page.evaluate(() => document.fonts.ready);
        await sleep(500);
        if (trust) {
            await page.click("#siteActionBtn");
            await page.waitForSelector(".toast");
            await sleep(600);
        }
        await page.screenshot({ path: path.join(CAPTURES, file) });
        await page.close();
    }

    await capturePopup("popup-light.png");
    await capturePopup("popup-dark.png", { theme: "dark" });
    await capturePopup("popup-trust.png", { trust: true });

    await capturePopup("popup-paused.png", { enabled: false });
    await seed();

    // The in-page notice, drawn by the real content script on a sample page.
    // *.example resolves to this local server (see --host-resolver-rules).
    const server = http.createServer((req, res) => {
        res.setHeader("content-type", "text/html");
        res.end(`<!doctype html><body style="margin:0;font:16px system-ui;background:#fafafa;color:#222">
            <div style="padding:14px 28px;border-bottom:1px solid #e5e5e5;font-weight:700">movies-stream.example</div>
            <div style="margin:22px;height:240px;border-radius:12px;background:#1b1b1b;display:grid;place-items:center">
              <button id="play" style="width:84px;height:84px;border-radius:50%;border:0;background:#fff;font-size:30px;cursor:pointer">&#9654;</button>
            </div>
            <div style="margin:0 22px;height:12px;width:46%;border-radius:7px;background:#e4e4e4"></div>
            <script>play.onclick = () => window.open("http://adserve.example:${PORT}/afu.php?zoneid=4512");</script></body>`);
    });
    await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
    const page = await browser.newPage();
    await page.setViewport({ width: 600, height: 420, deviceScaleFactor: 2.5 });
    await page.goto(`http://movies-stream.example:${PORT}/watch`);
    await page.click("#play");
    await page.waitForFunction(() => document.querySelector("badads-notice"), { timeout: 5000 });
    await sleep(500);
    await page.screenshot({ path: path.join(CAPTURES, "page-notice.png") });
    await page.close();
    server.close();

    const frame = await browser.newPage();
    await frame.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
    for (let i = 0; i < SHOTS.length; i += 1) {
        await frame.goto(`${fileUrl(path.join(__dirname, "store.html"))}?shot=${i + 1}`, { waitUntil: "load" });
        await frame.evaluate(() => document.fonts.ready);
        await sleep(150);
        await frame.screenshot({ path: path.join(SHOT_DIR, `${SHOTS[i]}.png`) });
    }
    await frame.close();
    console.log("screenshots written");
}

async function buildPromo(browser) {
    const outDir = path.join(ROOT, "store", "promo");
    fs.mkdirSync(outDir, { recursive: true });
    const page = await browser.newPage();
    for (const [tile, width, height] of [["small", 440, 280], ["marquee", 1400, 560]]) {
        await page.setViewport({ width, height, deviceScaleFactor: 1 });
        await page.goto(`${fileUrl(path.join(__dirname, "promo.html"))}?tile=${tile}`, { waitUntil: "load" });
        await page.evaluate(() => document.fonts.ready);
        await sleep(150);
        // Opaque page + no omitBackground -> 24-bit PNG, as the store requires.
        const name = tile === "small" ? "small-tile.png" : "marquee.png";
        await page.screenshot({ path: path.join(outDir, name) });
    }
    await page.close();
    console.log("promo tiles written");
}

async function main() {
    const mode = process.argv[2] || "all";
    const browser = await puppeteer.launch({
        headless: true,
        pipe: true,
        enableExtensions: [ROOT],
        args: ["--host-resolver-rules=MAP *.example 127.0.0.1"]
    });
    try {
        if (mode === "icons" || mode === "all") await buildIcons(browser);
        if (mode === "shots" || mode === "all") await buildShots(browser);
        if (mode === "promo" || mode === "all") await buildPromo(browser);
    } finally {
        await browser.close();
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
