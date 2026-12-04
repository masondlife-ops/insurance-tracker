/* ============================================================================
   hub-calendar.js -- subscribing a calendar to your follow-ups.

   Fills in the "Add to your calendar" section of the Automatic follow-ups
   sheet. All it really does is mint a token, store it in prefs and show you
   the resulting URL, because the feed itself does the work.

   Three things it is careful about, all for the same reason -- the URL IS the
   password:

   1. It will not hand out a link until prefs have actually reached the
      account. A token that only ever lived in this browser would give you a
      URL that answers 404, and you would not find that out until Google
      quietly failed to subscribe.
   2. It says, in plain words next to the link, that anyone holding it can
      read your follow-ups and your clients' names. That is true of every
      calendar subscription anywhere, and it is not the sort of thing to leave
      someone to work out.
   3. Replacing the link is one click and takes effect immediately, which is
      what makes a leaked URL recoverable rather than permanent.

   It also cannot work backwards, and says so: a subscribed calendar is
   read-only by Google's design, so ticking a follow-up off there does not mark
   it done in the hub.
   ========================================================================== */
(function (global) {
  "use strict";

  var PREF_TOKEN = "calendarToken";
  var PREF_ALARM = "calendarAlarm";

  var cfg = global.HUB_CLOUD || {};
  var box = document.getElementById("calFeed");
  if (!box) return;                                  // page has no such section

  function $(id) { return document.getElementById(id); }

  /* 32 random bytes as base64url: 43 characters, no padding, nothing in it
     that needs escaping in a URL. Guessing one is not a thing that happens. */
  function mintToken() {
    var bytes = new Uint8Array(32);
    (global.crypto || global.msCrypto).getRandomValues(bytes);
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function feedUrl(token) {
    /* Derived from the project URL the page is already configured with, so
       there is no second place to keep it in step. */
    return String(cfg.url || "").replace(/\/+$/, "") +
           "/functions/v1/calendar?t=" + encodeURIComponent(token);
  }

  function token() {
    return global.HubPrefs ? String(HubPrefs.get(PREF_TOKEN, "") || "") : "";
  }

  var busy = false;

  function render() {
    var synced = global.HubPrefs && HubPrefs.isSynced();
    var t = token();

    if (!cfg.url || !global.HubPrefs) {
      box.innerHTML = '<p class="hint">A calendar link needs the hub signed in to your account.</p>';
      return;
    }
    if (!synced) {
      box.innerHTML = '<p class="hint">Your settings are saved on this device only at the moment, ' +
        'so a calendar link would not work yet. Sign in and come back.</p>';
      return;
    }

    if (!t) {
      box.innerHTML =
        '<p class="hint" style="line-height:1.55">' +
        'Put your follow-ups in Google Calendar, Apple Calendar or Outlook. ' +
        'They stay in step on their own: log a deal and the follow-up turns up, ' +
        'correct an effective date and it moves. No exporting, no importing.' +
        '</p>' +
        '<div class="deal-actions"><button type="button" class="btn" id="calMake">' +
        'Create my calendar link</button></div>';
      $("calMake").addEventListener("click", make);
      return;
    }

    var url = feedUrl(t);
    box.innerHTML =
      '<p class="hint" style="margin:0 0 8px">Subscribe your calendar to this address:</p>' +
      '<input type="text" id="calUrl" class="wide" readonly value="' + esc(url) + '" ' +
      'style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px" ' +
      'aria-label="Your private calendar address">' +
      '<div class="deal-actions" style="margin-top:10px">' +
      '<button type="button" class="btn small" id="calCopy">Copy the address</button>' +
      '<button type="button" class="btn small secondary" id="calRotate">Replace this link</button>' +
      '<button type="button" class="btn small secondary" id="calOff">Turn it off</button>' +
      '</div>' +
      '<p class="hint" id="calSaid" style="min-height:18px;margin:8px 0 0"></p>' +

      '<p class="hint" style="line-height:1.55;margin-top:14px">' +
      '<strong>Treat this address like a password.</strong> Anyone who has it can read ' +
      'your follow-ups and your clients’ names, without signing in — that is how every ' +
      'calendar subscription works. Replacing the link stops the old one working straight away.' +
      '</p>' +
      '<p class="hint" style="line-height:1.55">' +
      'It only reads. Ticking a follow-up off in your calendar does not mark it done here; ' +
      'Google will not let a subscribed calendar send anything back. Do that in the hub and ' +
      'it drops out of the calendar on the next refresh.' +
      '</p>' +
      '<details style="margin-top:10px"><summary class="hint" style="cursor:pointer">How to subscribe</summary>' +
      '<p class="hint" style="line-height:1.55;margin-top:8px">' +
      '<strong>Google Calendar</strong> (do this on a computer — the phone app cannot add one): ' +
      'Other calendars, +, From URL, paste, Add calendar. It can take a few hours to appear the ' +
      'first time, and Google re-reads it every so often rather than instantly — that part is ' +
      'Google’s, not something the hub controls.<br>' +
      '<strong>iPhone:</strong> Settings, Calendar, Accounts, Add Account, Other, Add Subscribed Calendar.<br>' +
      '<strong>Outlook:</strong> Add calendar, Subscribe from web.' +
      '</p>' +
      '<p class="hint" style="line-height:1.55">' +
      'For a reminder on the day, set a notification on the calendar itself once it is added. ' +
      'Google ignores reminders that come from a feed.' +
      '</p></details>';

    $("calCopy").addEventListener("click", function () {
      var el = $("calUrl");
      el.select();
      var done = function () { said("Copied."); };
      if (global.navigator && navigator.clipboard) {
        navigator.clipboard.writeText(el.value).then(done, function () {
          said("Press " + (/Mac/.test(navigator.platform) ? "⌘" : "Ctrl") + "-C to copy it.");
        });
      } else { said("Press Ctrl-C to copy it."); }
    });
    $("calRotate").addEventListener("click", rotate);
    $("calOff").addEventListener("click", off);
  }

  function said(msg) { var el = $("calSaid"); if (el) el.textContent = msg || ""; }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* Written and flushed rather than left to the usual debounce: the whole point
     of the next screen is a URL that already works. */
  function save(value, then) {
    if (busy) return;
    busy = true;
    HubPrefs.set(PREF_TOKEN, value);
    HubPrefs.flush();
    busy = false;
    render();
    if (then) said(then);
  }

  function make() { save(mintToken(), "Your link is ready. It may take Google a few hours the first time."); }

  function rotate() {
    if (!global.confirm("Replace the link?\n\nAny calendar already subscribed to the old address will " +
                        "stop updating, and you will need to subscribe it again with the new one.")) return;
    save(mintToken(), "Replaced. The old address no longer works.");
  }

  function off() {
    if (!global.confirm("Turn the calendar feed off?\n\nThe address stops working and any calendar " +
                        "subscribed to it will stop updating. Nothing in the hub changes.")) return;
    save(undefined, "");
  }

  /* Prefs arrive from the account a moment after the page does, so the first
     render is often the "device only" one. Re-render when they land. */
  if (global.HubPrefs && HubPrefs.onChange) {
    HubPrefs.onChange(function (key) {
      if (key === null || key === PREF_TOKEN || key === PREF_ALARM) render();
    });
  }
  render();
})(window);
