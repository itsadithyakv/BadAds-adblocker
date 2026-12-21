// Runs in the page's MAIN world (every frame) so it sees the page's own calls.
// It never blocks anything itself: it only reports popup attempts to
// content.js, and the worker decides.
(() => {
    if (window.__badAdsOpenHookInstalled) return;
    Object.defineProperty(window, "__badAdsOpenHookInstalled", { value: true });

    const EVENT_NAME = "__badads_popup_attempt__";
    const dispatch = EventTarget.prototype.dispatchEvent;
    const nativeToString = Function.prototype.toString;

    function notifyAttempt(targetUrl, kind) {
        try {
            const detail = JSON.stringify({
                targetUrl: targetUrl == null ? "" : String(targetUrl),
                kind,
                time: Date.now()
            });
            dispatch.call(document, new CustomEvent(EVENT_NAME, { detail }));
        } catch {
            // Never break the page.
        }
    }

    // Keep wrapped functions looking native: some ad scripts check
    // `window.open.toString()` to detect blockers and switch techniques.
    function disguise(wrapper, original, name) {
        try {
            Object.defineProperty(wrapper, "name", { value: name, configurable: true });
            Object.defineProperty(wrapper, "toString", {
                value: () => nativeToString.call(original),
                configurable: true,
                writable: true
            });
        } catch {
            // ignore
        }
        return wrapper;
    }

    const opensNewContext = (target) => {
        const value = String(target || "").toLowerCase();
        return value !== "" && value !== "_self" && value !== "_parent" && value !== "_top";
    };

    // 1. window.open()
    const POPUNDER_WINDOW_MS = 800;
    let lastOpen = { at: 0, url: "" };
    const reportPopunder = () => {
        if (Date.now() - lastOpen.at <= POPUNDER_WINDOW_MS) notifyAttempt(lastOpen.url, "popunder");
    };

    const nativeOpen = window.open;
    if (typeof nativeOpen === "function") {
        window.open = disguise(
            function open(...args) {
                notifyAttempt(args[0], "window-open");
                const popup = nativeOpen.apply(this, args);
                lastOpen = { at: Date.now(), url: args[0] == null ? "" : String(args[0]) };
                // popup.blur() right after opening pushes it behind the page.
                try {
                    if (popup && typeof popup.blur === "function") {
                        const nativeBlur = popup.blur;
                        popup.blur = function blur() {
                            reportPopunder();
                            return nativeBlur.apply(this, arguments);
                        };
                    }
                } catch {
                    // Cross-origin window proxy: can't patch, the focus hook below still works.
                }
                return popup;
            },
            nativeOpen,
            "open"
        );
    }

    // Popunder signature: the opener grabs focus back right after opening a window.
    const nativeFocus = window.focus;
    if (typeof nativeFocus === "function") {
        window.focus = disguise(
            function focus() {
                reportPopunder();
                return nativeFocus.apply(this, arguments);
            },
            nativeFocus,
            "focus"
        );
    }

    // 2. Programmatic clicks on target=_blank anchors, including detached ones
    //    (`document.createElement("a"); a.target = "_blank"; a.click()`).
    const anchorProto = HTMLAnchorElement.prototype;
    const nativeAnchorClick = anchorProto.click;
    anchorProto.click = disguise(
        function click() {
            if (opensNewContext(this.target) && this.href) notifyAttempt(this.href, "anchor-click");
            return nativeAnchorClick.apply(this, arguments);
        },
        nativeAnchorClick,
        "click"
    );

    // 3. Synthetic click events dispatched straight at an anchor.
    EventTarget.prototype.dispatchEvent = disguise(
        function dispatchEvent(event) {
            try {
                if (
                    event &&
                    (event.type === "click" || event.type === "auxclick") &&
                    this instanceof HTMLAnchorElement &&
                    (opensNewContext(this.target) || event.button === 1) &&
                    this.href
                ) {
                    notifyAttempt(this.href, "synthetic-click");
                }
            } catch {
                // ignore
            }
            return dispatch.call(this, event);
        },
        dispatch,
        "dispatchEvent"
    );

    // 4. form.submit() into a new window.
    const formProto = HTMLFormElement.prototype;
    const nativeSubmit = formProto.submit;
    formProto.submit = disguise(
        function submit() {
            if (opensNewContext(this.target)) notifyAttempt(this.action, "form-submit");
            return nativeSubmit.apply(this, arguments);
        },
        nativeSubmit,
        "submit"
    );
})();
