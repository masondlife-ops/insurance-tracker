/* ============================================================================
   followup-rules.js -- the automatic follow-up rules, on their own.

   These rules used to live inside dashboard.js, which is fine while the only
   thing that reads them is the Requirements page. The calendar feed has to
   produce the same follow-ups from the same deals on a server, so the logic
   moved here and both sides call it. A second copy would drift -- that is
   exactly what went wrong with the branded duplicate of the hub -- so there
   is deliberately only one.

   No DOM, no prefs, no network: give it deals and rules, it gives back
   follow-ups. The caller is what differs. The page reads deals from the
   document and rules from HubPrefs; the feed reads both out of the database.

   Loads three ways on purpose, because three places need it:
     browser   <script src="followup-rules.js">   -> window.FollowupRules
     Node      require("./followup-rules.js")     -> module.exports  (tests)
     Deno      await import("./followup-rules.js")-> globalThis.FollowupRules
   The file has no import/export of its own, which is what lets a plain script
   also be a valid ES module.
   ========================================================================== */
(function () {
  "use strict";

  /* The built-in ids are "packet" and "review" and must stay that way: an item
     already ticked or edited was saved under auto:packet:<deal>, and changing
     the id would orphan that record and bring the follow-up back from the
     dead. */
  /* `from` is which of the deal's two dates a rule counts off:

       "written"   the day the policy was entered (d.date)
       "effective" the day it went in force (d.issuedDate, falling back to d.date)

     The packet is paperwork you send once you have WRITTEN the policy, so it
     counts from the written date. Dated off the issue date instead, a policy
     entered today but issuing in a fortnight pushed its packet a fortnight
     further out, and two policies written two weeks apart landed on one day
     because they happened to issue together.

     The review is the policy's anniversary, so that one does stay on the
     effective date. Anything absent means "effective", which is what every
     rule did before this field existed. */
  var BUILTIN = [
    { id: "packet", name: "Policy packet", after: 14, unit: "days",  only: "",    on: true, from: "written",   builtin: true },
    // Indexed only -- a plain UL does not get one.
    { id: "review", name: "Yearly review", after: 1,  unit: "years", only: "IUL", on: true, from: "effective", builtin: true }
  ];

  function cloneBuiltin() {
    return BUILTIN.map(function (r) {
      var c = {}; Object.keys(r).forEach(function (k) { c[k] = r[k]; }); return c;
    });
  }

  /* Absent means "never touched": the two built-ins apply. An empty ARRAY is a
     deliberate choice -- someone deleted them all -- and is respected. */
  function normalize(stored) {
    if (!Array.isArray(stored)) return cloneBuiltin();
    return stored.filter(function (r) { return r && r.id && r.name; });
  }

  function autoId(kind, dealId) { return "auto:" + kind + ":" + dealId; }

  function effectiveDate(d) { return d.issuedDate || d.date || ""; }
  function writtenDate(d) { return d.date || d.issuedDate || ""; }

  /* Which date this rule counts from. Unknown or missing values fall back to
     the effective date, so an older stored rule keeps behaving as it did. */
  function startFor(rule, d) {
    return (rule && rule.from === "written") ? writtenDate(d) : effectiveDate(d);
  }

  /* Midday, deliberately: dates here are calendar days, and parsing them at
     midnight UTC lands on the previous day for anyone west of Greenwich. */
  function dayVal(ds) {
    var t = new Date(String(ds) + "T12:00:00");
    return isNaN(t.getTime()) ? null : t;
  }
  function iso(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") +
           "-" + String(d.getDate()).padStart(2, "0");
  }

  function addDays(ds, n) {
    var d = dayVal(ds);
    if (!d) return null;
    d.setDate(d.getDate() + n);
    return iso(d);
  }
  function addYears(ds, n) {
    var d = dayVal(ds);
    if (!d) return null;
    d.setFullYear(d.getFullYear() + n);
    return iso(d);
  }
  function addMonths(ds, n) {
    var d = dayVal(ds);
    if (!d) return null;
    var day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + n);
    /* Clamp rather than roll over: 31 Jan plus one month is the end of
       February, not the 3rd of March. */
    var last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
    return iso(d);
  }

  function applyRule(r, eff) {
    var n = Math.round(Number(r.after) || 0);
    if (!n) return null;
    if (r.unit === "years") return addYears(eff, n);
    if (r.unit === "months") return addMonths(eff, n);
    return addDays(eff, n);
  }

  /* Roughly how far out a rule schedules, in days. Only used to decide whether
     an item should stay out of sight until its month comes round. */
  function ruleReach(r) {
    var n = Math.round(Number(r.after) || 0);
    if (r.unit === "years") return n * 365;
    if (r.unit === "months") return n * 30;
    return n;
  }
  function ruleWhen(r) {
    var n = Math.round(Number(r.after) || 0);
    var u = r.unit === "years" ? "year" : r.unit === "months" ? "month" : "day";
    /* Say which date it counts from, or the line is a quiet lie on any rule
       that does not use the effective date. */
    var anchor = (r && r.from === "written")
      ? " after the policy is written"
      : " after the policy takes effect";
    return n + " " + u + (n === 1 ? "" : "s") + anchor;
  }

  /* The whole point of the file.

       deals   the deal list as stored
       rules   what was in prefs, or null/undefined for "never touched"
       typeOf  how to work out a policy's type, for rules limited to one.
               Optional: without it a deal's own saved type is used and
               nothing is inferred from the product name.

     Declined and Cancelled deals are skipped -- there is nothing to follow up
     on -- and so is any deal with no effective date, since every rule counts
     from one. */
  function events(opts) {
    opts = opts || {};
    var typeOf = typeof opts.typeOf === "function"
      ? opts.typeOf
      : function (d) { return d && d.type ? d.type : null; };

    var live = normalize(opts.rules).filter(function (r) { return r.on !== false; });
    if (!live.length) return [];

    var out = [];
    (opts.deals || []).forEach(function (d) {
      if (d.status === "Declined" || d.status === "Cancelled") return;
      if (!effectiveDate(d) && !writtenDate(d)) return;
      var what = [d.carrier, d.policy].filter(Boolean).join(" · ");
      var type = typeOf(d);

      live.forEach(function (r) {
        if (r.only && type !== r.only) return;
        var start = startFor(r, d);
        if (!start) return;
        var when = applyRule(r, start);
        if (!when) return;
        out.push({ id: autoId(r.id, d.id), date: when, type: r.name,
                   client: d.client || "", note: what, done: false,
                   auto: true, from: (r.from === "written" ? "written" : "effective"),
                   far: ruleReach(r) >= 180 });
      });
    });
    return out;
  }

  /* A saved record always beats its automatic twin: that is how ticking one
     Done, editing it or deleting it sticks. Both the page and the feed have to
     agree on this, or a follow-up you already dealt with would come back in
     the calendar. Dismissed ones drop out entirely. */
  function merge(saved, auto) {
    var byId = {};
    (saved || []).forEach(function (e) { if (e && e.id) byId[e.id] = 1; });
    return (saved || []).filter(function (e) { return e && !e.dismissed; })
      .concat((auto || []).filter(function (e) { return !byId[e.id]; }));
  }

  /* Everything the calendar should carry.

     The page narrows this differently -- a review a year out stays out of
     sight until its month comes round -- but a calendar is exactly where you
     do want to see one, so nothing is hidden for being far off.

     What IS dropped is the back catalogue. Every deal ever written schedules a
     packet check-in fourteen days on, so a book going back to February carries
     the best part of a hundred of them, nearly all long gone. Subscribing
     would bury ten months of the calendar in reminders that were dealt with
     at the time. `from` is the cutoff: a date, before which follow-ups are
     left out. Anything still ahead is kept however far out it is.

     Items typed by hand are cut off at the same date. One you wrote in March
     and never ticked off is as stale as an automatic one. */
  function calendarItems(opts) {
    opts = opts || {};
    var out = merge(opts.saved, events(opts));
    var from = opts.from ? String(opts.from).slice(0, 10) : "";
    if (!from) return out;
    return out.filter(function (e) {
      var d = String(e.date || "").slice(0, 10);
      return d && d >= from;
    });
  }

  /* n days before the given day (today if none), as YYYY-MM-DD. What the feed
     works its cutoff out with, so it is tested here rather than invented
     again on the server. */
  function daysBefore(n, from) {
    var base = from ? dayVal(from) : new Date();
    if (!base) return null;
    base.setDate(base.getDate() - Math.round(Number(n) || 0));
    return iso(base);
  }

  var api = {
    BUILTIN: BUILTIN,
    cloneBuiltin: cloneBuiltin,
    normalize: normalize,
    autoId: autoId,
    effectiveDate: effectiveDate,
    writtenDate: writtenDate,
    startFor: startFor,
    addDays: addDays,
    addMonths: addMonths,
    addYears: addYears,
    applyRule: applyRule,
    ruleReach: ruleReach,
    ruleWhen: ruleWhen,
    events: events,
    merge: merge,
    calendarItems: calendarItems,
    daysBefore: daysBefore
  };

  if (typeof globalThis !== "undefined") globalThis.FollowupRules = api;
  if (typeof module === "object" && module && module.exports) module.exports = api;
})();
