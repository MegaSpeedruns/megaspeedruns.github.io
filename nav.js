(function () {
    // Date stamps shared by every page.
    function sameDay(a, b) {
        return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    }
    window.SiteDates = {
        time(ts) {
            return ts ? new Date(ts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "";
        },
        // "Nov 12, 2026, 3:04 PM"
        full(ts) {
            return ts ? new Date(ts).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
        },
        // "Today", "Yesterday" or "November 12, 2026"
        day(ts) {
            if (!ts) return "";
            const date = new Date(ts);
            const now = new Date();
            if (sameDay(date, now)) return "Today";
            if (sameDay(date, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return "Yesterday";
            return date.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
        },
        // Time for today, otherwise the date.
        short(ts) {
            if (!ts) return "";
            const date = new Date(ts);
            if (sameDay(date, new Date())) return this.time(ts);
            return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
        }
    };

    const IS_EMBED = /[?&]embed=1(&|$)/.test(location.search);
    const ON_CHAT_PAGE = /\/Chat\.html$/i.test(location.pathname);

    // Messages became Chat: the old Messages nav item is turned into the Chat link on every page.
    function chatNavItem() {
        const item = document.getElementById("messages-nav-item");
        if (item && !item.dataset.chat) {
            item.dataset.chat = "1";
            const link = item.querySelector("a");
            link.href = "Chat.html";
            link.textContent = "Chat";
            link.classList.toggle("active", ON_CHAT_PAGE);
            const pop = document.createElement("button");
            pop.type = "button";
            pop.className = "chat-pop-toggle";
            pop.title = "Pop out chat";
            pop.setAttribute("aria-label", "Pop out chat");
            pop.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M9 2h5v5M14 2 8 8M12 10v4H2V4h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            pop.addEventListener("click", (e) => {
                e.preventDefault();
                if (ON_CHAT_PAGE) ChatPopout.popOutFromChatPage("");
                else if (popState()) ChatPopout.close();
                else ChatPopout.open();
            });
            item.appendChild(pop);
        }
        return item;
    }

    function setMessagesVisible(visible) {
        const chatItem = chatNavItem();
        if (chatItem) chatItem.style.display = visible ? "" : "none";
        popoutAllowed = visible;
        renderPopout();
    }

    function setLoggedIn(loginEl) {
        loginEl.textContent = "Profile";
        loginEl.href = "Profile.html";
        setMessagesVisible(true);
    }

    function setLoggedOut(loginEl) {
        loginEl.textContent = "Login";
        loginEl.href = "Login.html";
        setMessagesVisible(false);
    }


    /* ---------- Alerts: unread numbers on Messages / Forums, sound for new messages ---------- */
    let alertUID = null;
    let dmIndexRef = null;
    let imIndexRef = null;
    let prevChatUnread = null;
    let dmUnread = 0;
    let imUnread = 0;
    let watchRef = null;
    let replyQueries = [];
    let prevUnread = null;
    let audioCtx = null;
    const forumCounts = {};

    function injectBadgeStyle() {
        if (document.getElementById("nav-badge-style")) return;
        const style = document.createElement("style");
        style.id = "nav-badge-style";
        style.textContent = POPOUT_CSS + ".nav-badge{display:inline-block;min-width:18px;height:18px;line-height:18px;margin-left:6px;padding:0 5px;border-radius:999px;background:#ef4444;color:#fff;font-size:11px;font-weight:700;text-align:center;vertical-align:middle;box-sizing:border-box;}";
        document.head.appendChild(style);
    }

    function setBadge(link, count) {
        if (!link) return;
        let badge = link.querySelector(".nav-badge");
        if (!count) {
            if (badge) badge.remove();
            return;
        }
        if (!badge) {
            injectBadgeStyle();
            badge = document.createElement("span");
            badge.className = "nav-badge";
            link.appendChild(badge);
        }
        badge.textContent = count > 99 ? "99+" : String(count);
    }

    function chatLink() { return document.querySelector("#messages-nav-item a"); }
    function forumLink() { return document.querySelector('a.nav-link[href="Forum.html"]'); }

    function renderChatBadge() {
        const total = dmUnread + imUnread;
        setBadge(chatLink(), total);
        setBadge(popBadgeHolder(), total);
    }

    function unlockAudio() {
        try {
            if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            if (audioCtx.state === "suspended") audioCtx.resume();
        } catch (err) { /* no audio available */ }
    }
    document.addEventListener("pointerdown", unlockAudio);
    document.addEventListener("keydown", unlockAudio);

    const SOUND_KEY = "chatSound";   // "on" when the user turned it on; muted by default
    function soundOn() { try { return localStorage.getItem(SOUND_KEY) === "on"; } catch (err) { return false; } }
    function playMessageSound() {
        if (!soundOn()) return;
        try {
            unlockAudio();
            if (!audioCtx || audioCtx.state !== "running") return;
            const now = audioCtx.currentTime;
            [[880, 0], [1318.5, 0.12]].forEach(([freq, offset]) => {
                const osc = audioCtx.createOscillator();
                const gain = audioCtx.createGain();
                osc.type = "sine";
                osc.frequency.value = freq;
                gain.gain.setValueAtTime(0.0001, now + offset);
                gain.gain.exponentialRampToValueAtTime(0.18, now + offset + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.28);
                osc.connect(gain);
                gain.connect(audioCtx.destination);
                osc.start(now + offset);
                osc.stop(now + offset + 0.3);
            });
        } catch (err) { /* ignore */ }
    }

    function renderForumBadge() {
        let total = 0;
        Object.keys(forumCounts).forEach(k => { total += forumCounts[k]; });
        setBadge(forumLink(), total);
        document.dispatchEvent(new CustomEvent("sitealerts:forum"));
    }

    function clearReplyQueries() {
        replyQueries.forEach(q => q.off());
        replyQueries = [];
        Object.keys(forumCounts).forEach(k => delete forumCounts[k]);
    }

    function stopAlerts() {
        if (dmIndexRef) dmIndexRef.off();
        if (watchRef) watchRef.off();
        if (imIndexRef) imIndexRef.off();
        dmIndexRef = watchRef = imIndexRef = null;
        prevChatUnread = null;
        dmUnread = imUnread = 0;
        clearReplyQueries();
        alertUID = null;
        prevUnread = null;
        renderChatBadge();
        setBadge(forumLink(), 0);
    }

    function startAlerts(uid) {
        if (alertUID === uid) return;
        stopAlerts();
        alertUID = uid;

        dmIndexRef = db.ref("dmIndex/" + uid);
        dmIndexRef.on("value", (snap) => {
            let total = 0;
            snap.forEach(child => { total += Number((child.val() || {}).unread) || 0; });
            dmUnread = total;
            renderChatBadge();
            if (prevUnread !== null && total > prevUnread) playMessageSound();
            prevUnread = total;
        }, (err) => console.warn("Message alerts unavailable:", err.message));

        imIndexRef = db.ref("imIndex/" + uid);
        imIndexRef.on("value", (snap) => {
            let total = 0;
            snap.forEach(child => { total += Number((child.val() || {}).unread) || 0; });
            imUnread = total;
            renderChatBadge();
            if (prevChatUnread !== null && total > prevChatUnread) playMessageSound();
            prevChatUnread = total;
        }, (err) => console.warn("Chat alerts unavailable:", err.message));

        watchRef = db.ref("forumWatch/" + uid);
        watchRef.on("value", (snap) => {
            clearReplyQueries();
            const username = localStorage.getItem("username");
            snap.forEach(child => {
                const watch = child.val() || {};
                if (!watch.category) return;
                let query = db.ref("forum/" + watch.category + "/" + child.key + "/replies").orderByKey();
                if (watch.lastKey) query = query.startAfter(watch.lastKey);
                query.on("value", (replies) => {
                    let count = 0;
                    replies.forEach(r => {
                        const reply = r.val() || {};
                        const mine = reply.authorUID ? reply.authorUID === uid : reply.author === username;
                        if (!mine) count++;
                    });
                    forumCounts[child.key] = count;
                    renderForumBadge();
                });
                replyQueries.push(query);
            });
            renderForumBadge();
        }, (err) => console.warn("Forum alerts unavailable:", err.message));
    }

    window.SiteAlerts = {
        forumCounts,
        // Follow a thread; replies after lastKey count as new.
        watchThread(category, threadId, lastKey) {
            const user = typeof auth !== "undefined" && auth.currentUser;
            if (!user || !category || !threadId) return Promise.resolve();
            return db.ref("forumWatch/" + user.uid + "/" + threadId)
                .set({ category: category, lastKey: lastKey || "" })
                .catch(err => console.warn("Could not update forum watch:", err.message));
        }
    };

    /* ---------- Chat popout: stays on every page until closed ---------- */
    const POPOUT_CSS =
        "#messages-nav-item{display:flex;align-items:center;white-space:nowrap;}"
        + ".chat-pop-toggle{background:none;border:none;color:inherit;opacity:.65;cursor:pointer;padding:2px 4px;margin-left:2px;vertical-align:middle;line-height:0;}"
        + ".chat-pop-toggle:hover{opacity:1;}"
        + "#chat-pop{position:fixed;right:20px;bottom:0;width:360px;max-width:calc(100vw - 16px);z-index:9000;display:flex;flex-direction:column;"
        + "background:#131d2f;border:1px solid #334155;border-bottom:none;border-radius:12px 12px 0 0;box-shadow:0 -6px 28px rgba(0,0,0,.45);overflow:hidden;font-family:inherit;}"
        + "#chat-pop.cp-anim{transition:height .18s ease;}"
        + "#chat-pop.cp-open{height:min(520px,calc(100vh - 80px));}"
        + "#chat-pop.cp-min{height:40px;}"
        + "#chat-pop .cp-bar{flex:0 0 40px;display:flex;align-items:center;gap:4px;padding:0 6px 0 14px;background:linear-gradient(135deg,#1e3a8a 0%,#1d4ed8 100%);color:#fff;cursor:pointer;user-select:none;}"
        + "#chat-pop .cp-title{flex:1;font-weight:700;font-size:14px;display:flex;align-items:center;}"
        + "#chat-pop .cp-bar button{width:28px;height:28px;padding:0;border:none;border-radius:6px;background:transparent;color:#dbeafe;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;}"
        + "#chat-pop .cp-bar button:hover{background:rgba(255,255,255,.15);color:#fff;}"
        + "#chat-pop .cp-body{flex:1;min-height:0;}"
        + "#chat-pop.cp-min .cp-body{visibility:hidden;}"
        + "#chat-pop iframe{width:100%;height:100%;border:0;display:block;background:#131d2f;}"
        + "@media (max-width:480px){#chat-pop{right:8px;}}";

    const POP_KEY = "chatPopout";   // "open", "min", or absent when closed
    let popoutAllowed = false;
    let popEl = null;

    function popState() {
        try { return localStorage.getItem(POP_KEY) || ""; } catch (err) { return ""; }
    }
    function setPopState(value) {
        try {
            if (value) localStorage.setItem(POP_KEY, value);
            else localStorage.removeItem(POP_KEY);
        } catch (err) { /* storage unavailable */ }
    }
    function popBadgeHolder() { return popEl && popEl.querySelector(".cp-title"); }

    function icon(path) {
        return '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="' + path + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    }

    function buildPopout() {
        popEl = document.createElement("div");
        popEl.id = "chat-pop";
        popEl.innerHTML =
            '<div class="cp-bar" title="Chat">'
            + '<span class="cp-title">Chat</span>'
            + '<button type="button" class="cp-full" title="Open chat page">' + icon("M9 2h5v5M7 14H2V9M14 2 9.5 6.5M2 14l4.5-4.5") + '</button>'
            + '<button type="button" class="cp-sound"></button>'
            + '<button type="button" class="cp-minbtn" title="Minimize">' + icon("M3 8h10") + '</button>'
            + '<button type="button" class="cp-close" title="Close">' + icon("M4 4l8 8M12 4l-8 8") + '</button>'
            + '</div><div class="cp-body"></div>';
        popEl.querySelector(".cp-bar").addEventListener("click", (e) => {
            if (e.target.closest("button")) return;
            ChatPopout.toggleMinimized();
        });
        // Stopped here: the button swaps its own icon, so the bar would no longer see the click came from a button.
        popEl.querySelector(".cp-minbtn").addEventListener("click", (e) => { e.stopPropagation(); ChatPopout.toggleMinimized(); });
        popEl.querySelector(".cp-close").addEventListener("click", () => ChatPopout.close());
        const soundBtn = popEl.querySelector(".cp-sound");
        const renderSound = () => {
            const on = soundOn();
            soundBtn.title = on ? "Mute chat sound" : "Unmute chat sound";
            soundBtn.setAttribute("aria-pressed", String(on));
            soundBtn.innerHTML = icon("M2 6v4h2l9 3.5V2.5L4 6H2ZM5 10l1.2 3.5" + (on ? "" : "M1.5 1.5l13 13"));
            soundBtn.style.opacity = on ? "1" : ".55";
        };
        renderSound();
        soundBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            try { localStorage.setItem(SOUND_KEY, soundOn() ? "off" : "on"); } catch (err) { /* storage unavailable */ }
            renderSound();
        });
        popEl.querySelector(".cp-full").addEventListener("click", () => {
            let chatId = "";
            try { chatId = localStorage.getItem("chatPopoutChat") || ""; } catch (err) { /* storage unavailable */ }
            setPopState("");
            location.href = "Chat.html" + (chatId ? "?chat=" + encodeURIComponent(chatId) : "");
        });
        document.body.appendChild(popEl);
        // Only animate after the first paint, so the window doesn't slide in on every page load.
        requestAnimationFrame(() => requestAnimationFrame(() => popEl && popEl.classList.add("cp-anim")));
    }

    function setFrameHidden(hidden) {
        const frame = popEl && popEl.querySelector("iframe");
        if (!frame) return;
        try {
            frame.contentWindow.__chatPopoutHidden = hidden;
            if (!hidden) frame.contentWindow.dispatchEvent(new Event("chatpopout:shown"));
        } catch (err) { /* frame not reachable */ }
    }

    function renderPopout() {
        const state = popState();
        if (IS_EMBED || ON_CHAT_PAGE || !popoutAllowed || !state || !document.body) {
            if (popEl) { popEl.remove(); popEl = null; }
            return;
        }
        if (!popEl) buildPopout();
        popEl.classList.toggle("cp-open", state === "open");
        popEl.classList.toggle("cp-min", state === "min");
        popEl.querySelector(".cp-minbtn").title = state === "min" ? "Restore" : "Minimize";
        popEl.querySelector(".cp-minbtn").innerHTML = state === "min" ? icon("M4 10l4-4 4 4") : icon("M3 8h10");
        // The chat loads with the page even while minimized, so restoring it is instant.
        if (!popEl.querySelector("iframe")) {
            const frame = document.createElement("iframe");
            frame.title = "Chat";
            frame.src = "Chat.html?embed=1";
            frame.addEventListener("load", () => setFrameHidden(popState() !== "open"));
            popEl.querySelector(".cp-body").appendChild(frame);
        }
        setFrameHidden(state !== "open");
        renderChatBadge();
    }

    window.ChatPopout = {
        open() { setPopState("open"); renderPopout(); },
        close() { setPopState(""); renderPopout(); },
        toggleMinimized() { setPopState(popState() === "open" ? "min" : "open"); renderPopout(); },
        // From the full chat page: keep the current chat in the window and go back to browsing.
        popOutFromChatPage(chatId) {
            try { if (chatId) localStorage.setItem("chatPopoutChat", chatId); } catch (err) { /* storage unavailable */ }
            setPopState("open");
            const ref = document.referrer;
            if (ref && ref.indexOf(location.origin) === 0 && !/\/Chat\.html/i.test(ref)) history.back();
            else location.href = "index.html";
        }
    };

    // Opening, minimizing or closing in one tab applies to the other open tabs too.
    window.addEventListener("storage", (e) => { if (e.key === POP_KEY) renderPopout(); });

    function applyLoginState() {
        injectBadgeStyle();
        const loginEl = document.getElementById("login");
        if (!loginEl) return;

        if (localStorage.getItem("username")) {
            setLoggedIn(loginEl);
        } else {
            setLoggedOut(loginEl);
        }

        if (typeof auth === "undefined" || typeof db === "undefined") return;

        auth.onAuthStateChanged(async (user) => {
            if (!user) {
                setLoggedOut(loginEl);
                localStorage.removeItem("username");
                stopAlerts();
                return;
            }
            try {
                const snapshot = await db.ref("users/" + user.uid).once("value");
                const username = snapshot.val()?.username;
                if (username) localStorage.setItem("username", username);
                setLoggedIn(loginEl);
            } catch (err) {
                console.error("Failed to fetch username:", err);
                setLoggedOut(loginEl);
            }

            // The popout's own copy of this script leaves alerts to the page around it.
            if (!IS_EMBED) startAlerts(user.uid);

            if (window.DMCrypto) {
                try {
                    await window.DMCrypto.ensureLocalIdentity(user.uid);
                } catch (err) {
                    console.error("Failed to set up messaging identity:", err);
                }
            }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", applyLoginState);
    } else {
        applyLoginState();
    }
})();
