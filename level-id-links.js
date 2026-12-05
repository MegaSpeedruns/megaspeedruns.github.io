// Turns every "ID: 123456" on the page into a Webmeka link with an info icon,
// followed by a Mega Man Maker icon that asks the game to open that level.
(function () {
    const WEBMEKA_URL = "https://megamaker.webmeka.io/level-data.php?id=";
    const GAME_URL = "megamaker://";
    const MMM_ICON = "Mega%20Speedruns_files/mmm-icon.png";
    const FALLBACK_ICON = "data:image/svg+xml," + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20">'
        + '<rect width="20" height="20" rx="4" fill="#1d6fe0"/>'
        + '<path d="M4 15V5h2.6L10 10.2 13.4 5H16v10h-2.4V9.2L10 14.4 6.4 9.2V15z" fill="#fff"/>'
        + '</svg>');

    function addStyle() {
        const style = document.createElement("style");
        style.textContent =
            ".lvl-id-link{color:inherit;text-decoration:none;}"
            + ".lvl-id-link:hover{text-decoration:underline;}"
            // a.lvl-id-link > span beats the level list's own "span" rules (left-aligned text).
            + "a.lvl-id-link>span.lvl-info-icon{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;margin-left:5px;border-radius:50%;"
            + "background:#2563eb;color:#fff;font:bold 11px/1 Georgia,serif;text-align:center;padding:2px 0 0;vertical-align:middle;box-sizing:border-box;}"
            + ".lvl-play-icon{display:inline-block;width:18px;height:18px;margin-left:6px;vertical-align:middle;"
            + "background:var(--mmm-icon) center/contain no-repeat;border-radius:3px;image-rendering:pixelated;}"
            + ".lvl-play-icon:hover,.lvl-id-link:hover .lvl-info-icon{filter:brightness(1.3);}";
        document.head.appendChild(style);
        document.documentElement.style.setProperty("--mmm-icon", 'url("' + FALLBACK_ICON + '")');

        // Use the real Mega Man Maker logo when the file exists.
        const probe = new Image();
        probe.onload = () => document.documentElement.style.setProperty("--mmm-icon", 'url("' + MMM_ICON + '")');
        probe.src = MMM_ICON;
    }

    function enhance() {
        let found = false;
        document.querySelectorAll("span").forEach(span => {
            if (span.children.length) return;
            const match = /^ID:\s*(\d{3,})$/.exec(span.textContent.trim());
            if (!match) return;
            const id = match[1];
            found = true;

            const info = document.createElement("a");
            info.className = "lvl-id-link";
            info.href = WEBMEKA_URL + id;
            info.target = "_blank";
            info.rel = "noopener";
            info.title = "View Level On Webmeka";
            info.textContent = id;
            const icon = document.createElement("span");
            icon.className = "lvl-info-icon";
            icon.textContent = "i";
            info.appendChild(icon);

            const play = document.createElement("a");
            play.className = "lvl-play-icon";
            play.href = GAME_URL + id;
            play.title = "Open Level In Mega Man Maker";
            play.setAttribute("aria-label", play.title);

            span.textContent = "ID: ";
            span.appendChild(info);
            span.appendChild(play);
        });
        if (found) addStyle();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", enhance);
    } else {
        enhance();
    }
})();
