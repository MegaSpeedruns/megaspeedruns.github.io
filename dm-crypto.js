(function () {
    const ALG = { name: "ECDH", namedCurve: "P-256" };
    const AES = { name: "AES-GCM", length: 256 };

    function keyStorageKey(uid) {
        return "dmPrivateKey_" + uid;
    }

    function oldKeysStorageKey(uid) {
        return "dmOldPrivateKeys_" + uid;
    }

    function bufToB64(buf) {
        return btoa(String.fromCharCode(...new Uint8Array(buf)));
    }

    function b64ToBuf(b64) {
        return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    }

    function parseJwk(raw) {
        try {
            const jwk = JSON.parse(raw);
            return jwk && jwk.x && jwk.y ? jwk : null;
        } catch (err) {
            return null;
        }
    }

    // True when both JWKs describe the same key pair (same public point).
    function samePair(rawA, rawB) {
        const a = parseJwk(rawA);
        const b = parseJwk(rawB);
        return !!a && !!b && a.x === b.x && a.y === b.y;
    }

    // Short id of a key pair (its public point), used to tell which key a chat key was wrapped for.
    function keyIdOf(raw) {
        const jwk = parseJwk(raw);
        return jwk ? jwk.x + "." + jwk.y : "";
    }

    function publicJwkOf(privateRaw) {
        const jwk = parseJwk(privateRaw);
        return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, ext: true, key_ops: [] });
    }

    function importPrivate(raw) {
        return crypto.subtle.importKey("jwk", JSON.parse(raw), ALG, true, ["deriveKey"]);
    }

    function importPublic(raw) {
        const jwk = JSON.parse(raw);
        return crypto.subtle.importKey("jwk", { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, ext: true }, ALG, true, []);
    }

    function getOldKeys(uid) {
        try {
            const list = JSON.parse(localStorage.getItem(oldKeysStorageKey(uid)) || "[]");
            return Array.isArray(list) ? list : [];
        } catch (err) {
            return [];
        }
    }

    // Keeps a replaced private key on this device so messages sent to it can still be read here.
    function rememberOldKey(uid, raw) {
        if (!parseJwk(raw)) return;
        const list = getOldKeys(uid);
        if (list.some(k => samePair(k, raw))) return;
        list.push(raw);
        try { localStorage.setItem(oldKeysStorageKey(uid), JSON.stringify(list)); } catch (err) { /* storage unavailable */ }
    }

    // One key pair per account. The copy in the database is the reference; this device's copy
    // is only a cache. Any disagreement between the three places is repaired here, so every
    // device ends up using the key other people are encrypting to.
    async function loadKeyPair(uid) {
        const [privSnap, pubSnap] = await Promise.all([
            db.ref("dmKeys/" + uid + "/privateKey").once("value"),
            db.ref("users/" + uid + "/publicKey").once("value")
        ]);
        const serverPriv = parseJwk(privSnap.val()) ? privSnap.val() : null;
        const serverPub = parseJwk(pubSnap.val()) ? pubSnap.val() : null;
        let stored = null;
        try { stored = localStorage.getItem(keyStorageKey(uid)); } catch (err) { /* storage unavailable */ }
        const localPriv = parseJwk(stored) ? stored : null;

        let chosen = null;
        if (serverPriv && serverPub && samePair(serverPriv, serverPub)) chosen = serverPriv;
        else if (localPriv && serverPub && samePair(localPriv, serverPub)) chosen = localPriv;
        else if (serverPriv) chosen = serverPriv;
        else if (localPriv) chosen = localPriv;

        if (!chosen) {
            const keyPair = await crypto.subtle.generateKey(ALG, true, ["deriveKey"]);
            chosen = JSON.stringify(await crypto.subtle.exportKey("jwk", keyPair.privateKey));
        }

        [localPriv, serverPriv].forEach(raw => {
            if (raw && !samePair(raw, chosen)) rememberOldKey(uid, raw);
        });

        if (!serverPriv || !samePair(serverPriv, chosen)) {
            await db.ref("dmKeys/" + uid + "/privateKey").set(chosen);
        }
        if (!serverPub || !samePair(serverPub, chosen)) {
            await db.ref("users/" + uid + "/publicKey").set(publicJwkOf(chosen));
        }
        currentRaw[uid] = chosen;
        try { localStorage.setItem(keyStorageKey(uid), chosen); } catch (err) { /* storage unavailable */ }
        return importPrivate(chosen);
    }

    const pendingKeyPairs = {};
    const currentRaw = {};   // uid -> the private JWK this page is using

    // Shared between every caller on the page, so two callers can never create two different keys.
    function ensureKeyPair(uid) {
        if (!pendingKeyPairs[uid]) {
            pendingKeyPairs[uid] = loadKeyPair(uid).catch(err => {
                delete pendingKeyPairs[uid];
                throw err;
            });
        }
        return pendingKeyPairs[uid];
    }

    async function ensureLocalIdentity(uid) {
        await ensureKeyPair(uid);
    }

    async function getPublicKeyRawFor(uid) {
        const snap = await db.ref("users/" + uid + "/publicKey").once("value");
        return parseJwk(snap.val()) ? snap.val() : null;
    }

    async function getPublicKeyFor(uid) {
        const raw = await getPublicKeyRawFor(uid);
        return raw ? importPublic(raw) : null;
    }

    async function deriveSharedKey(privateKey, publicKey) {
        return crypto.subtle.deriveKey({ name: "ECDH", public: publicKey }, privateKey, AES, false, ["encrypt", "decrypt"]);
    }

    // Current shared key first, then shared keys made from this device's replaced private keys.
    async function deriveSharedKeys(uid, publicKey) {
        const keys = [await deriveSharedKey(await ensureKeyPair(uid), publicKey)];
        for (const raw of getOldKeys(uid)) {
            try {
                keys.push(await deriveSharedKey(await importPrivate(raw), publicKey));
            } catch (err) {
                console.warn("Skipping an unusable old key:", err);
            }
        }
        return keys;
    }

    async function encryptText(sharedKey, text) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const encoded = new TextEncoder().encode(text);
        const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, sharedKey, encoded);
        return { ciphertext: bufToB64(ciphertext), iv: bufToB64(iv) };
    }

    async function decryptText(sharedKey, ciphertextB64, ivB64) {
        const ciphertext = b64ToBuf(ciphertextB64);
        const iv = b64ToBuf(ivB64);
        const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, sharedKey, ciphertext);
        return new TextDecoder().decode(plainBuf);
    }

    // Tries each key in turn; throws the last error when none of them fits.
    async function decryptWithAny(keys, ciphertextB64, ivB64) {
        let lastErr = new Error("No keys available");
        for (const key of keys) {
            try {
                return await decryptText(key, ciphertextB64, ivB64);
            } catch (err) {
                lastErr = err;
            }
        }
        throw lastErr;
    }

    function conversationId(uidA, uidB) {
        return [uidA, uidB].sort().join("_");
    }

    /* ---------- Group chats ----------
       Each chat has one random AES key. It is never stored in the clear: every member gets
       their own copy, encrypted with the ECDH key shared between that member and whoever added them. */

    function generateChatKey() {
        return crypto.subtle.generateKey(AES, true, ["encrypt", "decrypt"]);
    }

    async function wrapChatKey(myUID, chatKey, memberPublicRaw) {
        const myPrivateKey = await ensureKeyPair(myUID);
        const myPrivateRaw = currentRaw[myUID];
        const wrapKey = await deriveSharedKey(myPrivateKey, await importPublic(memberPublicRaw));
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const raw = await crypto.subtle.exportKey("raw", chatKey);
        const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrapKey, raw);
        return { ct: bufToB64(ciphertext), iv: bufToB64(iv), by: myUID, byPub: publicJwkOf(myPrivateRaw), forKey: keyIdOf(memberPublicRaw) };
    }

    async function unwrapChatKey(myUID, wrapped) {
        const wrapKeys = await deriveSharedKeys(myUID, await importPublic(wrapped.byPub));
        let lastErr = new Error("No keys available");
        for (const wrapKey of wrapKeys) {
            try {
                const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBuf(wrapped.iv) }, wrapKey, b64ToBuf(wrapped.ct));
                return await crypto.subtle.importKey("raw", raw, AES, true, ["encrypt", "decrypt"]);
            } catch (err) {
                lastErr = err;
            }
        }
        throw lastErr;
    }

    window.DMCrypto = {
        ensureLocalIdentity,
        ensureKeyPair,
        getPublicKeyFor,
        getPublicKeyRawFor,
        deriveSharedKey,
        deriveSharedKeys,
        encryptText,
        decryptText,
        decryptWithAny,
        conversationId,
        generateChatKey,
        wrapChatKey,
        unwrapChatKey,
        keyIdOf
    };
})();
