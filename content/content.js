// Isolated-world content script (every frame). Reports *trusted* user signals
// to the worker. Synthetic events from page scripts are ignored, so an ad script
// can't fake a click to earn popup permission.
(() => {
    if (window.__badAdsContentInstalled) return;
    window.__badAdsContentInstalled = true;

    const INTERACTION_PING_INTERVAL_MS = 400;
    const EVENT_NAME = "__badads_popup_attempt__";
    let lastInteractionPing = 0;
    let contextAlive = true;

    function send(type, payload) {
        if (!contextAlive) return;
        try {
            const pending = chrome.runtime.sendMessage({ type, ...payload });
            // MV3 returns a promise; swallow "receiving end does not exist".
            if (pending && typeof pending.catch === "function") pending.catch(() => {});
        } catch {
            // Extension was reloaded/updated: this script is orphaned.
            contextAlive = false;
        }
    }

    function reportInteraction(event) {
        if (!event.isTrusted) return;
        const now = Date.now();
        if (now - lastInteractionPing < INTERACTION_PING_INTERVAL_MS) return;
        lastInteractionPing = now;
        send("USER_INTERACTION", {});
    }

    // Ad overlays are huge, transparent or empty anchors stacked over the page.
    function isSuspiciousAnchor(anchor) {
        try {
            const rect = anchor.getBoundingClientRect();
            const viewportArea = Math.max(1, window.innerWidth * window.innerHeight);
            const visibleW = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
            const visibleH = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
            const coverage = (visibleW * visibleH) / viewportArea;

            // Only top-level documents: an iframe is often entirely one ad/player.
            if (window.top === window && coverage > 0.6) return true;

            let node = anchor;
            for (let depth = 0; node && depth < 5; depth += 1, node = node.parentElement) {
                const style = getComputedStyle(node);
                if (parseFloat(style.opacity) < 0.1 || style.visibility === "hidden") return true;
            }

            const style = getComputedStyle(anchor);
            const hasContent =
                (anchor.innerText || "").trim().length > 0 ||
                anchor.querySelector("img, svg, picture, video, canvas, [style*='background']");
            const positioned = style.position === "fixed" || style.position === "absolute";
            return !hasContent && positioned && rect.width * rect.height > 40000;
        } catch {
            return false;
        }
    }

    function reportClickedLink(event) {
        if (!event.isTrusted) return;
        if (event.type === "auxclick" && event.button !== 1) return;

        const path = typeof event.composedPath === "function" ? event.composedPath() : [];
        const anchor =
            path.find((node) => node instanceof HTMLAnchorElement && node.href) ||
            event.target?.closest?.("a[href], area[href]");
        if (!anchor || !/^https?:/i.test(anchor.href)) return;

        const target = String(anchor.target || "").toLowerCase();
        const newContext =
            (target && target !== "_self" && target !== "_parent" && target !== "_top") ||
            event.button === 1 ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey;

        send("LINK_CLICK", {
            targetUrl: anchor.href,
            newContext: Boolean(newContext),
            suspicious: newContext ? isSuspiciousAnchor(anchor) : false
        });
    }

    document.addEventListener(EVENT_NAME, (event) => {
        let data;
        try {
            data = JSON.parse(event.detail);
        } catch {
            return;
        }
        send("SCRIPT_POPUP_ATTEMPT", { targetUrl: data?.targetUrl || "", kind: data?.kind || "" });
    });

    ["pointerdown", "keydown", "touchstart"].forEach((name) => {
        window.addEventListener(name, reportInteraction, { capture: true, passive: true });
    });

    // Capture phase on window: runs before page handlers can stopPropagation().
    window.addEventListener("click", reportClickedLink, { capture: true });
    // Middle-click never fires "click" in Chrome; it fires "auxclick".
    window.addEventListener("auxclick", reportClickedLink, { capture: true });

    window.addEventListener(
        "submit",
        (event) => {
            if (event.isTrusted) send("FORM_SUBMIT", {});
        },
        { capture: true }
    );

    // -----------------------------------------------------------------------
    // "Popup blocked · Open" notice (top frame only). Lives in a closed shadow
    // root so page CSS can't restyle it and page scripts can't reach it.
    // -----------------------------------------------------------------------
    if (window.top !== window) return;

    const NOTICE_MS = 5000;
    let notice = null;

    function noticeStyles(dark) {
        const bg = dark ? "#26221f" : "#f3eee9";
        const hi = dark ? "rgba(255,255,255,0.06)" : "#ffffff";
        const lo = dark ? "rgba(0,0,0,0.55)" : "rgba(166,148,132,0.5)";
        const ink = dark ? "#f4ede6" : "#1d1712";
        const muted = dark ? "#a99f95" : "#7d7268";
        return `
            :host { all: initial; }
            .card {
                position: fixed; right: 18px; bottom: 18px; z-index: 2147483647;
                display: flex; align-items: center; gap: 12px;
                min-width: 260px; max-width: min(380px, calc(100vw - 36px));
                padding: 10px 10px 10px 12px; border-radius: 18px;
                background: ${bg}; color: ${ink};
                box-shadow: -6px -6px 14px ${hi}, 8px 8px 20px ${lo};
                font: 13px/1.3 "Segoe UI", system-ui, -apple-system, sans-serif;
                animation: in 280ms cubic-bezier(0.23, 1, 0.32, 1) both;
            }
            .card.out { animation: out 180ms cubic-bezier(0.23, 1, 0.32, 1) both; }
            .mark {
                flex: none; width: 30px; height: 30px; border-radius: 9px;
                display: grid; place-items: center;
                background: linear-gradient(180deg, #ff8a2b, #ff6600); color: #fff;
                font: 800 17px/1 "Segoe UI", system-ui, sans-serif; letter-spacing: -0.04em;
            }
            .text { flex: 1; min-width: 0; }
            .title { font-weight: 700; }
            .host { color: ${muted}; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
            button {
                all: unset; cursor: pointer; flex: none; border-radius: 12px;
                font: 700 12.5px/1 "Segoe UI", system-ui, sans-serif;
                transition: transform 120ms cubic-bezier(0.23, 1, 0.32, 1);
            }
            button:active { transform: scale(0.95); }
            button:focus-visible { outline: 2px solid #ff6600; outline-offset: 2px; }
            .open {
                padding: 9px 13px; color: #ff6600; background: ${bg};
                box-shadow: -3px -3px 7px ${hi}, 3px 3px 8px ${lo};
            }
            .close {
                width: 28px; height: 28px; display: grid; place-items: center;
                color: ${muted}; font-size: 16px; font-weight: 400;
            }
            @keyframes in { from { opacity: 0; transform: translateY(12px) scale(0.97); } }
            @keyframes out { to { opacity: 0; transform: translateY(8px) scale(0.98); } }
            @media (prefers-reduced-motion: reduce) { .card, .card.out { animation-duration: 1ms; } }
        `;
    }

    function hideNotice() {
        if (!notice) return;
        const { el, card } = notice;
        clearTimeout(notice.timer);
        notice = null;
        card.classList.add("out");
        setTimeout(() => el.remove(), 220);
    }

    function armTimer(ms = NOTICE_MS) {
        clearTimeout(notice.timer);
        notice.timer = setTimeout(hideNotice, ms);
    }

    async function showNotice(url) {
        let host = "";
        try {
            host = new URL(url).hostname.replace(/^www\./, "");
        } catch {
            return;
        }

        if (notice) {
            notice.count += 1;
            notice.url = url;
            notice.title.textContent = `${notice.count} popups blocked`;
            notice.hostLabel.textContent = host;
            armTimer();
            return;
        }

        let dark = false;
        try {
            dark = (await chrome.storage.local.get("theme")).theme === "dark";
        } catch {
            contextAlive = false;
            return;
        }

        const hostEl = document.createElement("badads-notice");
        const root = hostEl.attachShadow({ mode: "closed" });
        const style = document.createElement("style");
        style.textContent = noticeStyles(dark);

        const card = document.createElement("div");
        card.className = "card";
        card.setAttribute("role", "status");

        const mark = document.createElement("div");
        mark.className = "mark";
        mark.textContent = "b.";

        const text = document.createElement("div");
        text.className = "text";
        const title = document.createElement("div");
        title.className = "title";
        title.textContent = "Popup blocked";
        const hostLine = document.createElement("div");
        hostLine.className = "host";
        hostLine.textContent = host;
        text.append(title, hostLine);

        const open = document.createElement("button");
        open.className = "open";
        open.textContent = "Open";
        open.title = "Open it anyway";

        const close = document.createElement("button");
        close.className = "close";
        close.textContent = "×";
        close.setAttribute("aria-label", "Dismiss");

        card.append(mark, text, open, close);
        root.append(style, card);
        (document.body || document.documentElement).appendChild(hostEl);

        notice = { el: hostEl, card, title, hostLabel: hostLine, count: 1, url, timer: 0 };

        open.addEventListener("click", (event) => {
            if (!event.isTrusted || !notice) return;
            send("OPEN_BLOCKED", { url: notice.url });
            hideNotice();
        });
        close.addEventListener("click", (event) => {
            if (event.isTrusted) hideNotice();
        });
        card.addEventListener("pointerenter", () => clearTimeout(notice?.timer));
        card.addEventListener("pointerleave", () => notice && armTimer(2000));
        armTimer();
    }

    chrome.runtime.onMessage.addListener((message) => {
        if (message?.type === "BADADS_BLOCKED" && message.url) showNotice(message.url);
    });
})();
