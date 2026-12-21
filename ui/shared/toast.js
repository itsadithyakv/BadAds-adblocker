// Toast notifications for the popup.
// Needs a container with role="status" aria-live="polite" so screen readers
// announce each message.
(function (global) {
    "use strict";

    const ICONS = {
        success:
            '<svg viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6.2 5 8.6l4.6-5.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        error: "!",
        info: "i"
    };
    const MAX_VISIBLE = 2;

    function dismiss(node) {
        if (!node || node.classList.contains("is-leaving")) return;
        node.classList.add("is-leaving");
        node.addEventListener("animationend", () => node.remove(), { once: true });
        setTimeout(() => node.remove(), 400); // fallback when animations are off
    }

    // message: string, or an array of parts where [text, true] renders bold.
    // Text is always set with textContent, so user input is never parsed as HTML.
    function show(region, { message, tone = "success", action = null, duration } = {}) {
        if (!region) return null;
        const visible = region.querySelectorAll(".toast:not(.is-leaving)");
        if (visible.length >= MAX_VISIBLE) dismiss(visible[0]);

        const node = document.createElement("div");
        node.className = "toast";
        node.dataset.tone = tone;

        const icon = document.createElement("span");
        icon.className = "toast__icon";
        icon.innerHTML = ICONS[tone] || ICONS.info;

        const text = document.createElement("span");
        text.className = "toast__text";
        for (const part of [].concat(message)) {
            const [value, bold] = Array.isArray(part) ? part : [part, false];
            const span = document.createElement(bold ? "strong" : "span");
            span.textContent = value;
            text.appendChild(span);
        }
        node.append(icon, text);

        if (action) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "toast__action";
            button.textContent = action.label;
            button.addEventListener("click", () => {
                action.run();
                dismiss(node);
            });
            node.appendChild(button);
        }

        region.appendChild(node);

        const life = duration ?? (action ? 5000 : 2800);
        let timer = setTimeout(() => dismiss(node), life);
        node.addEventListener("pointerenter", () => clearTimeout(timer));
        node.addEventListener("pointerleave", () => {
            timer = setTimeout(() => dismiss(node), 1500);
        });
        return node;
    }

    global.BadAdsToast = { show, dismiss };
})(typeof self !== "undefined" ? self : globalThis);
