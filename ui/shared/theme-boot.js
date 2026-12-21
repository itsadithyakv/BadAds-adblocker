// Loaded in <head> before CSS paints so the popup never flashes the wrong theme.
// localStorage mirrors chrome.storage.local "theme" for a synchronous read.
document.documentElement.dataset.theme = localStorage.getItem("badads-theme") === "dark" ? "dark" : "light";
