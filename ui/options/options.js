// Toolbar popup. chrome.storage is the source of truth; every render reads
// from local state that storage.onChanged keeps current. User actions update
// the UI optimistically first, so the popup never waits on a storage round-trip.
const Policy = self.BadAdsPolicy;

const $ = (id) => document.getElementById(id);
const els = {
    toggleBtn: $("toggleBtn"),
    statusText: $("statusText"),
    siteCount: $("siteCount"),
    blockedCount: $("blockedCount"),
    resetCounterBtn: $("resetCounterBtn"),
    themeBtn: $("themeBtn"),
    noticesBtn: $("noticesBtn"),
    whitelistCount: $("whitelistCount"),
    siteActionBtn: $("siteActionBtn"),
    siteActionLabel: $("siteActionLabel"),
    form: $("whitelistForm"),
    input: $("whitelistInput"),
    list: $("whitelistList"),
    toastRegion: $("toastRegion")
};

const STATE_KEYS = ["enabled", "blockedCount", "whitelist", "siteCounts", "theme", "notices"];
const state = { enabled: true, blockedCount: 0, whitelist: [], siteCounts: {}, theme: "light", notices: true };
let activeHost = null; // hostname of the current tab, or null for browser pages
let firstRender = true;
let toggling = false;

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const toast = (options) => BadAdsToast.show(els.toastRegion, options);

const ICON_X =
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function restartAnimation(el, className) {
    el.classList.remove(className);
    void el.offsetWidth;
    el.classList.add(className);
}

function setCount(el, to) {
    const from = Number(el.dataset.value ?? to);
    el.dataset.value = String(to);
    if (from === to && !firstRender) return;
    if (firstRender || reduceMotion.matches || to < from) {
        el.textContent = String(to);
        return;
    }
    const start = performance.now();
    const step = (t) => {
        const p = Math.min(1, (t - start) / 320);
        el.textContent = String(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3))));
        if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    restartAnimation(el, "bump");
}

function renderPower() {
    const { enabled } = state;
    els.toggleBtn.setAttribute("aria-pressed", String(enabled));
    els.toggleBtn.setAttribute("aria-label", enabled ? "Pause protection" : "Resume protection");
    const title = enabled ? "Protected" : "Paused";
    if (els.statusText.textContent !== title) {
        els.statusText.textContent = title;
        if (!firstRender) restartAnimation(els.statusText, "is-swapping");
    }
}

function renderPrefs() {
    const dark = state.theme === "dark";
    if (document.documentElement.dataset.theme !== state.theme) {
        document.documentElement.classList.add("theme-switching");
        document.documentElement.dataset.theme = state.theme;
        requestAnimationFrame(() => document.documentElement.classList.remove("theme-switching"));
    }
    localStorage.setItem("badads-theme", state.theme);
    els.themeBtn.setAttribute("aria-pressed", String(dark));
    els.noticesBtn.setAttribute("aria-pressed", String(state.notices));
}

function findAllowEntry(host) {
    return state.whitelist.find((entry) => Policy.isAllowlisted(host, [entry])) || null;
}

function renderSite() {
    const { siteActionBtn, siteActionLabel } = els;
    if (!activeHost) {
        siteActionBtn.disabled = true;
        siteActionBtn.dataset.allowed = "false";
        siteActionLabel.textContent = "Not available here";
        setCount(els.siteCount, 0);
        return;
    }

    const entry = findAllowEntry(activeHost);
    siteActionBtn.disabled = false;
    siteActionBtn.dataset.allowed = String(Boolean(entry));
    siteActionLabel.textContent = entry ? "Trusted · Remove" : "Trust this site";
    siteActionBtn.setAttribute("aria-label", entry ? `Stop trusting ${entry}` : `Trust ${activeHost}`);
    setCount(els.siteCount, state.siteCounts?.[Policy.getRootHost(activeHost)] || 0);
}

// Keyed diff so only added/removed rows animate; the rest stay still.
function renderList(list) {
    const existing = new Map(
        [...els.list.querySelectorAll(".list-item:not(.is-leaving)")].map((li) => [li.dataset.site, li])
    );

    for (const [site, li] of existing) {
        if (list.includes(site)) continue;
        li.classList.remove("is-entering");
        li.classList.add("is-leaving");
        const drop = () => li.remove();
        li.addEventListener("animationend", drop, { once: true });
        setTimeout(drop, 320);
    }

    // Newest first, so what you just added appears right under the input.
    [...list].reverse().forEach((site, index) => {
        let li = existing.get(site);
        if (!li) {
            li = buildListItem(site);
            if (!firstRender) li.classList.add("is-entering");
        }
        const anchor = els.list.children[index];
        if (anchor !== li) els.list.insertBefore(li, anchor || null);
    });
}

function buildListItem(site) {
    const li = document.createElement("li");
    li.className = "list-item";
    li.dataset.site = site;

    const text = document.createElement("span");
    text.className = "site";
    text.textContent = site;
    text.title = site;

    const removeBtn = document.createElement("button");
    removeBtn.className = "remove-btn";
    removeBtn.type = "button";
    removeBtn.innerHTML = ICON_X;
    removeBtn.setAttribute("aria-label", `Remove ${site}`);
    removeBtn.title = "Remove";
    removeBtn.addEventListener("click", () => removeSite(site));

    li.append(text, removeBtn);
    return li;
}

function render() {
    renderPrefs();
    renderPower();
    setCount(els.blockedCount, state.blockedCount);
    els.whitelistCount.textContent = String(state.whitelist.length);
    renderSite();
    renderList(state.whitelist);
    firstRender = false;
}

function flashItem(site) {
    const li = els.list.querySelector(`.list-item[data-site="${CSS.escape(site)}"]`);
    if (!li) return;
    restartAnimation(li, "is-flash");
    li.scrollIntoView({ block: "nearest", behavior: reduceMotion.matches ? "auto" : "smooth" });
}

function rejectInput(message) {
    els.input.setAttribute("aria-invalid", "true");
    restartAnimation(els.input, "shake");
    toast({ message, tone: "error" });
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
async function readList() {
    const { whitelist } = await chrome.storage.local.get("whitelist");
    return (Array.isArray(whitelist) ? whitelist : []).map(Policy.normalizeSite).filter(Boolean);
}

async function addSite(raw, { fromInput = false, restoreIndex = null } = {}) {
    const site = Policy.normalizeSite(raw);
    if (!site) {
        if (fromInput) rejectInput("Type a site, like example.com");
        return;
    }
    if (!Policy.isValidSite(site)) {
        if (fromInput) rejectInput([["“" + site + "”", true], " isn't a website"]);
        return;
    }

    const list = await readList();
    const covering = list.find((entry) => Policy.isAllowlisted(site, [entry]));
    if (covering) {
        toast({
            tone: "info",
            message: covering === site ? [[site, true], " is already trusted"] : [[site, true], " is covered by ", [covering, true]]
        });
        flashItem(covering);
        if (fromInput) els.input.select();
        return;
    }

    if (restoreIndex === null) list.push(site);
    else list.splice(Math.min(restoreIndex, list.length), 0, site);
    await chrome.storage.local.set({ whitelist: list });

    if (fromInput) {
        els.input.value = "";
        els.input.removeAttribute("aria-invalid");
    }
    toast(
        restoreIndex === null
            ? { message: ["Trusted ", [site, true]], action: { label: "Undo", run: () => removeSite(site, { silent: true }) } }
            : { message: ["Restored ", [site, true]] }
    );
}

async function removeSite(site, { silent = false } = {}) {
    const list = await readList();
    const index = list.indexOf(site);
    if (index === -1) return;
    list.splice(index, 1);
    await chrome.storage.local.set({ whitelist: list });

    toast(
        silent
            ? { tone: "info", message: ["Removed ", [site, true]] }
            : {
                  tone: "info",
                  message: ["Removed ", [site, true]],
                  action: { label: "Undo", run: () => addSite(site, { restoreIndex: index }) }
              }
    );
}

async function toggleProtection() {
    if (toggling) return; // ignore double-clicks while the write is in flight
    toggling = true;
    const enabled = !state.enabled;

    state.enabled = enabled;
    renderPower();
    if (enabled) restartAnimation(els.toggleBtn, "is-rippling");

    try {
        await chrome.storage.local.set({ enabled });
    } catch {
        state.enabled = !enabled; // roll back if the write failed
        renderPower();
        toast({ tone: "error", message: "Couldn't change protection" });
    } finally {
        toggling = false;
    }
}

async function setPref(key, value) {
    state[key] = value;
    renderPrefs();
    await chrome.storage.local.set({ [key]: value });
}

async function resetCounter() {
    const previous = state.blockedCount;
    if (!previous) return;
    await chrome.storage.local.set({ blockedCount: 0 });
    toast({
        tone: "info",
        message: "Total reset",
        action: { label: "Undo", run: () => chrome.storage.local.set({ blockedCount: previous }) }
    });
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
function applyStorage(data) {
    state.enabled = data.enabled !== false;
    state.blockedCount = Number(data.blockedCount) || 0;
    state.whitelist = (Array.isArray(data.whitelist) ? data.whitelist : []).map(Policy.normalizeSite).filter(Boolean);
    state.siteCounts = data.siteCounts && typeof data.siteCounts === "object" ? data.siteCounts : {};
    state.theme = data.theme === "dark" ? "dark" : "light";
    state.notices = data.notices !== false;
}

async function init() {
    const [data, tabs] = await Promise.all([
        chrome.storage.local.get(STATE_KEYS),
        chrome.tabs.query({ active: true, currentWindow: true })
    ]);
    activeHost = Policy.getHost(tabs?.[0]?.url || "");
    applyStorage(data);
    render();
}

chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "local" || !STATE_KEYS.some((key) => key in changes)) return;
    if (toggling && Object.keys(changes).every((key) => key === "enabled")) return;
    applyStorage(await chrome.storage.local.get(STATE_KEYS));
    render();
});

els.toggleBtn.addEventListener("click", toggleProtection);
els.resetCounterBtn.addEventListener("click", resetCounter);
els.themeBtn.addEventListener("click", () => setPref("theme", state.theme === "dark" ? "light" : "dark"));
els.noticesBtn.addEventListener("click", () => {
    setPref("notices", !state.notices);
    toast({ tone: "info", message: state.notices ? "Block notices on" : "Block notices off", duration: 1600 });
});

els.form.addEventListener("submit", (event) => {
    event.preventDefault();
    addSite(els.input.value, { fromInput: true });
});
els.input.addEventListener("input", () => els.input.removeAttribute("aria-invalid"));
els.input.addEventListener("animationend", () => els.input.classList.remove("shake"));

els.siteActionBtn.addEventListener("click", () => {
    if (!activeHost) return;
    const entry = findAllowEntry(activeHost);
    if (entry) removeSite(entry);
    else addSite(activeHost);
});

init();
