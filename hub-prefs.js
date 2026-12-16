/* ===========================================================================
   Shared preference store for the agent hub.

   Preferences used to be scattered across a handful of localStorage keys, which
   meant they were per-BROWSER: customise your tiles on the laptop, open the hub
   on your phone, and you were back to defaults with no explanation. This keeps
   one object, writes it through to localStorage (instant, works offline) and to
   the user_prefs table (so it follows the account).

   Degrades on purpose: if supabase-prefs-setup.sql hasn't been run yet, or the
   user is offline, every call still works and simply stays local. Nothing in
   the hub should ever break because prefs couldn't reach the cloud.
   =========================================================================== */
(function (global) {
  "use strict";

  var LOCAL_KEY  = "agentHub.prefs.v1";
  var THEME_KEY  = "agentHub.theme.v1";          // legacy: still the fast-boot cache
  var OWNER_KEY  = "agentHub.prefs.owner.v1";    // which account the local copy is for
  var TABLE      = "user_prefs";
  var SAVE_DELAY = 800;

  /* Keys that belong to ONE account and must never travel between accounts on
     a shared browser. Everything else here is a taste -- theme, contract level
     -- and carrying it over is a courtesy. A calendar token is not a taste: it
     is the address that serves that agent's client names.

     localStorage is per-BROWSER, so signing into a second account inherits the
     first account's prefs object. The two "keep local-only keys" merges below
     then handed the second account the first one's token, and the feed, seeing
     two accounts matching one token, refused to serve EITHER of them. That is
     not hypothetical either: it is how a live calendar went dead for eleven
     days without a word, and it is why these keys go up only when this session
     actually set them. */
  var ACCOUNT_KEYS = { calendarToken: true };

  var prefs   = {};
  var sb      = null;
  var userId  = null;
  var timer   = null;
  var cloudOk = false;   // flips true once a cloud read/write succeeds
  var listeners = [];

  /* Nothing is written to the account until the cloud copy has been read and
     merged. Before that this device's prefs are only a guess at the truth, and
     writing them would delete whatever the account has that this browser has
     never seen. That is not hypothetical: it is how a calendar link created on
     a phone was lost minutes later by opening the hub on a laptop. */
  var ready = false;

  /* Set at attach: the prefs sitting in this browser were left by a DIFFERENT
     account. Only then are account-scoped keys withheld -- on your own account
     a token minted offline must still find its way up. */
  var foreignLocal = false;

  /* The keys this session has actually set or cleared. Only these are applied
     on a write; everything else comes from the account as it stands at that
     moment. So a key another device added after this page loaded survives,
     and a key deleted here still goes -- which a blind merge could not do. */
  var touched = {};

  function clone(o) { try { return JSON.parse(JSON.stringify(o)); } catch (e) { return {}; } }

  function ownerOf() {
    try { return localStorage.getItem(OWNER_KEY) || ""; } catch (e) { return ""; }
  }
  function setOwner(uid) {
    try { localStorage.setItem(OWNER_KEY, String(uid || "")); } catch (e) {}
  }

  function readLocal() {
    try { return JSON.parse(localStorage.getItem(LOCAL_KEY)) || {}; } catch (e) { return {}; }
  }
  function writeLocal() {
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(prefs)); } catch (e) {}
  }

  /* Pull the old standalone keys in once, so nobody loses settings they
     already had. Only fills gaps -- never overwrites a real prefs value. */
  function absorbLegacy() {
    var changed = false;
    try {
      var t = localStorage.getItem(THEME_KEY);
      if (t && prefs.theme == null) { prefs.theme = t; changed = true; }
    } catch (e) {}
    return changed;
  }

  function notify(key) {
    listeners.forEach(function (fn) {
      try { fn(key, prefs); } catch (e) { console.error("prefs listener failed", e); }
    });
  }

  /* The theme is read by a tiny synchronous script in each page's <head> to
     avoid a flash of the wrong palette, and that script can't wait on us.
     So the legacy key stays the boot cache and prefs stays the source of truth. */
  function mirrorTheme() {
    try {
      if (prefs.theme) localStorage.setItem(THEME_KEY, prefs.theme);
      else localStorage.removeItem(THEME_KEY);
    } catch (e) {}
  }

  function scheduleSave() {
    writeLocal();
    mirrorTheme();
    if (!sb || !userId) return;
    clearTimeout(timer);
    timer = setTimeout(pushCloud, SAVE_DELAY);
  }

  /* Read, apply only what this session changed, write. The extra read costs a
     round trip on a save that is already debounced by 800ms, and it is what
     makes two devices safe to use at once. */
  function pushCloud() {
    if (!sb || !userId || !ready) return;
    var mine = Object.keys(touched);
    if (!mine.length) return;                 // nothing of ours to write

    return sb.from(TABLE).select("data").eq("user_id", userId).maybeSingle()
      .then(function (res) {
        if (res && res.error) { cloudOk = false; return; }

        var remote = (res && res.data && res.data.data) || null;
        var out = (remote && typeof remote === "object") ? clone(remote) : {};
        mine.forEach(function (k) {
          if (k in prefs) out[k] = prefs[k];
          else delete out[k];                 // a deletion here is still a deletion
        });

        /* Anything this device has never touched but the account does not have
           either is still ours to contribute -- a first sync from a browser
           that has been offline. Account-scoped keys are the exception: an
           account that has no token gets one only by minting it, never by
           inheriting whatever this browser happened to be holding. */
        Object.keys(prefs).forEach(function (k) {
          if (k in out) return;
          if (ACCOUNT_KEYS[k] && foreignLocal) return;
          out[k] = prefs[k];
        });

        var changed = JSON.stringify(out) !== JSON.stringify(prefs);
        prefs = clone(out);
        writeLocal();
        mirrorTheme();

        return sb.from(TABLE)
          .upsert({ user_id: userId, data: out, updated_at: new Date().toISOString() },
                  { onConflict: "user_id" })
          .then(function (r2) {
            if (r2 && r2.error) { cloudOk = false; return; }
            cloudOk = true;
            touched = {};                     // ours are on the account now
            if (changed) notify(null);        // another device had something to say
          });
      })
      .catch(function () { cloudOk = false; });
  }

  var API = {
    /* Call as early as possible; safe before login. */
    boot: function () {
      prefs = readLocal();
      if (absorbLegacy()) writeLocal();
      return API;
    },

    /* Called once the page has an authenticated supabase client. Merges what's
       in the cloud with what's on this device, preferring the cloud for keys it
       actually has, then re-saves so both ends agree. */
    attachCloud: function (client, uid) {
      sb = client; userId = uid;
      if (!sb || !userId) return Promise.resolve(prefs);
      return sb.from(TABLE).select("data").eq("user_id", userId).maybeSingle()
        .then(function (res) {
          if (res && res.error) {
            /* Most likely the table doesn't exist yet -- stay local, stay
               quiet. ready stays false on purpose: a read that failed tells us
               nothing about what the account holds, so writing over it would
               be a guess. The next page load tries again. */
            cloudOk = false;
            return prefs;
          }
          cloudOk = true;
          var remote = (res && res.data && res.data.data) || null;
          /* Whose prefs are sitting in this browser? If they were left by a
             different account, its account-scoped keys are not ours to keep or
             to show -- the calendar panel would otherwise offer another
             agent's link as though it were yours. */
          var foreign = !!(ownerOf() && ownerOf() !== userId);
          foreignLocal = foreign;
          if (remote && typeof remote === "object") {
            var local = prefs;
            prefs = clone(remote);
            // Keep any local-only keys the cloud copy hasn't seen yet.
            Object.keys(local).forEach(function (k) {
              if (k in prefs) return;
              if (ACCOUNT_KEYS[k] && foreign) return;
              prefs[k] = local[k];
            });
          } else if (foreign) {
            Object.keys(ACCOUNT_KEYS).forEach(function (k) { delete prefs[k]; });
          }
          if (foreign) {
            /* and it must not be pushed up either */
            Object.keys(ACCOUNT_KEYS).forEach(function (k) { delete touched[k]; });
          }
          setOwner(userId);
          writeLocal();
          mirrorTheme();
          /* Only now is this device's copy a true picture of the account, so
             only now may it write. Anything set during the wait is still in
             `touched` and goes out with this push. */
          ready = true;
          notify(null);
          pushCloud();
          return prefs;
        })
        .catch(function () { cloudOk = false; return prefs; });
    },

    get: function (key, fallback) {
      var v = prefs[key];
      return (v === undefined || v === null) ? fallback : v;
    },

    set: function (key, value) {
      if (value === undefined) delete prefs[key];
      else prefs[key] = value;
      touched[key] = true;
      scheduleSave();
      notify(key);
      return API;
    },

    all: function () { return clone(prefs); },

    /* fn(changedKey, prefs). changedKey is null for a bulk cloud merge. */
    onChange: function (fn) { if (typeof fn === "function") listeners.push(fn); return API; },

    /* True only once the cloud has actually answered -- the settings panel uses
       this to tell the user their prefs are device-only until the SQL is run. */
    isSynced: function () { return cloudOk; },

    /* Flush immediately, e.g. before a sign-out. */
    flush: function () { clearTimeout(timer); pushCloud(); }
  };

  global.HubPrefs = API.boot();
})(typeof globalThis !== "undefined" ? globalThis : window);
