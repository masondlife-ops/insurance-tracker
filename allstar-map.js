/* ============================================================================
   allstar-map.js -- turning All Star OS client records into hub deals.

   The agency's tracker is the one you are OBLIGED to fill in, so it is the
   one you type into; this pulls what you typed back out and into the hub.
   One direction only, and not by choice: their MCP can read client records
   but has no tool that writes one. The only write it offers sets six daily
   activity counters, which is not a deal.

   THE RULE, decided 2026-12-16: the hub wins. An import may fill a field the
   hub has left blank, and may add a deal the hub has never seen. It may never
   overwrite a value already there. Anything that disagrees is reported for a
   person to look at, never applied.

   That is not timidity. The hub holds things All Star has no idea about --
   chargebacks, cancellations, carrier debt, what a deal actually paid -- and
   an import that could reach those would undo real work the first time the
   two disagreed. Which they do: a deal marked Declined here still reads
   "sale" over there.

   Chargebacks and cancellations are deliberately NOT kept in All Star, so
   every one of them disagrees forever. Those are expected, not conflicts, and
   flagging them would bury the real ones in noise a month in.

   No DOM, no network, no app state: hand it records and deals, get back a
   plan. Nothing here applies anything.
   ========================================================================== */
(function () {
  "use strict";

  /* Outcomes that exist in the hub and nowhere else. All Star keeps saying
     "sale" for these, correctly from its point of view, so a disagreement on
     one is silence rather than a flag. */
  var TERMINAL = ["Declined", "Cancelled", "Chargeback"];

  /* Fields an import is allowed to touch at all. Deliberately short: no
     commission (the hub prices that itself from the comp guide), no carrier
     debt, no beneficiaries, nothing sensitive. */
  /* client is deliberately NOT here. nameFits links "Shelly" to "Shelly Smith"
     on purpose -- that is what stops a first import duplicating the whole
     book. Having linked them, reporting the difference as a disagreement
     contradicts the decision that was just made, and a name is the field most
     likely to differ harmlessly between two systems. The hub's spelling
     stands; All Star's is not news. */
  var FIELDS = ["carrier", "policy", "policyNumber", "type", "ap", "monthly", "face",
                "date", "issuedDate", "status"];

  function isTerminal(s) { return TERMINAL.indexOf(String(s || "")) >= 0; }

  function blank(v) {
    return v === null || v === undefined || String(v).trim() === "";
  }

  function normName(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }

  function tokens(s) {
    return normName(s).split(" ").filter(Boolean);
  }

  /* The words that actually name the person. Two things get dropped:

     A parenthetical note. "David Pruitt (Annamarie, grandson)" is a reminder
     of who referred him, not part of his name, and it was enough on its own
     to stop his deal linking and duplicate him.

     A lone initial. "David M Pruitt" and "David Pruitt" are one man, but the
     M is a word the other name does not contain, so the subset test failed.

     Dropped for COMPARISON only -- nothing rewrites what either book stores. */
  function nameWords(s) {
    var bare = String(s || "").replace(/\([^)]*\)/g, " ");
    return tokens(bare).filter(function (w) { return w.length > 1; });
  }

  /* One name is the other, shorter. The two books are typed by hand into
     different boxes, so the same person is "Shelly" in one and "Shelly Smith"
     in the other, "Franklin Walker Jr" and "Franklin martell walker Jr". An
     exact match links neither, and a first import that links neither
     duplicates the entire book. */
  function nameFits(a, b) {
    var x = nameWords(a), y = nameWords(b);
    if (!x.length || !y.length) return false;
    if (x[0] !== y[0]) return false;                 // never merge two people
    var small = x.length <= y.length ? x : y;
    var large = small === x ? y : x;
    return small.every(function (w) { return large.indexOf(w) >= 0; });
  }

  function num(v) {
    if (blank(v)) return null;
    var n = Number(String(v).replace(/[$,]/g, ""));
    return isFinite(n) ? n : null;
  }

  /* Same value, written differently. "540" and 540 are the same premium, and
     an import that called those a conflict would flag every deal it ever
     linked. */
  function same(a, b) {
    if (blank(a) && blank(b)) return true;
    if (blank(a) || blank(b)) return false;
    var x = num(a), y = num(b);
    if (x !== null && y !== null) return x === y;
    return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  }

  function quoteOf(rec) {
    var q = rec && rec.selected_quote;
    return (q && typeof q === "object") ? q : {};
  }

  /* The product name -- "Eagle Select 3", not "Whole Life".
     All Star's quote screen has a product picker, but it is optional and on
     every record seen so far it was left unset, so the quote came back with
     carrier and policy_type only. Which key it uses when somebody DOES pick
     one is therefore unknown. Rather than wait to find out and ship a second
     time, take the first of the plausible spellings that turns up. Unknown
     key means blank, which is where this field already was. */
  var PRODUCT_KEYS = ["product", "product_name", "plan", "plan_name", "policy_name"];
  function productOf(q) {
    for (var i = 0; i < PRODUCT_KEYS.length; i++) {
      var v = q[PRODUCT_KEYS[i]];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return "";
  }

  /* All Star's three sale states, read into the hub's five. It has no word
     for a chargeback or a cancellation, which is the whole reason for
     TERMINAL above. */
  function statusFrom(rec) {
    var s = String((rec && rec.sale_status) || "").toLowerCase();
    if (s === "missed") return "Declined";
    if (s === "sale") return blank(rec.issue_date) ? "Submitted" : "Issued";
    return "Submitted";
  }

  function mapRecord(rec) {
    var q = quoteOf(rec);
    return {
      allstarId: (rec && rec.id) || "",
      client: (rec && rec.client_name) || "",
      carrier: q.carrier || "",
      policy: productOf(q),
      /* The carrier's own number for the policy. Empty on every record seen
         so far -- it is not a field this agent fills in over there -- but it
         rides along in the list payload, so mapping it costs nothing and it
         fills itself the day somebody does start typing it. */
      policyNumber: (rec && rec.policy_number) || "",
      type: q.policy_type || "",
      ap: num(rec && rec.annual_premium),
      monthly: num(q.premium),
      face: num(q.coverage),
      date: (rec && (rec.submit_date || rec.date)) || "",
      issuedDate: (rec && rec.issue_date) || "",
      status: statusFrom(rec)
    };
  }

  /* Find the hub deal a record already is. By the stored id once one import
     has run; before that by name and premium together, because the first
     import meets a book that was typed in by hand and must LINK to it rather
     than duplicate every deal in it. */
  /* Close enough to be the same policy. Proportional, because $12 apart on a
     $1,300 premium is a revision and $12 apart on a $40 premium is a
     different deal. Capped so a very large premium cannot drift far in
     absolute terms. */
  function apNear(a, b) {
    if (a === null || b === null) return false;
    if (a <= 0 || b <= 0) return false;
    var gap = Math.abs(a - b), big = Math.max(a, b);
    return gap <= Math.min(big * 0.02, 150);
  }

  function findDeal(deals, mapped) {
    var i, d;
    for (i = 0; i < deals.length; i++) {
      d = deals[i];
      if (d && d.allstarId && d.allstarId === mapped.allstarId) return d;
    }
    if (!mapped.client || mapped.ap === null) return null;

    /* Premium does half the work and the name does the other half; neither is
       enough alone. If two deals both fit, link NEITHER -- a wrong link
       silently merges two clients, which is far worse than leaving one for a
       person to do. */
    var hits = [];
    for (i = 0; i < deals.length; i++) {
      d = deals[i];
      if (!d || d.allstarId) continue;              // already linked elsewhere
      if (!nameFits(d.client, mapped.client)) continue;
      if (num(d.ap) === mapped.ap) { hits.push(d); continue; }

      /* A near-miss on premium, corroborated. The two books are typed
         separately and a premium gets revised between them -- one real deal
         sat $1 a month apart and was duplicated for it. But "about the same
         premium" is far too weak on its own, so it only counts when the
         carrier or the written date agrees as well. Two independent facts
         matching, with the name, is stronger evidence than a penny-perfect
         premium alone. */
      if (!apNear(num(d.ap), mapped.ap)) continue;
      if (same(d.carrier, mapped.carrier) || same(d.date, mapped.date)) hits.push(d);
    }
    return hits.length === 1 ? hits[0] : null;
  }

  /* What an import WOULD do. Returns three lists and applies none of them:
       create -- records with no deal here yet
       fill   -- blanks an import may fill in, per deal
       flags  -- disagreements, for a person to settle
     `link` is counted separately from `fill` so a first run can say "matched
     5 of your deals" rather than looking like it invented them. */
  function plan(opts) {
    opts = opts || {};
    var records = opts.records || [];
    var deals = opts.deals || [];
    var out = { create: [], fill: [], flags: [], linked: 0 };

    records.forEach(function (rec) {
      var mapped = mapRecord(rec);
      var deal = findDeal(deals, mapped);

      if (!deal) {
        out.create.push(mapped);
        return;
      }

      var fills = {};
      var linking = !deal.allstarId;
      if (linking) { fills.allstarId = mapped.allstarId; out.linked++; }

      /* A deal that declined, cancelled or charged back did not issue, whatever
         All Star still calls it. Neither its status nor an issue date may come
         across -- not as a fill, not as a flag. All Star is not wrong, it just
         has no word for these, so it would disagree forever. */
      var closed = isTerminal(deal.status);

      FIELDS.forEach(function (f) {
        var here = deal[f], there = mapped[f];
        if (closed && (f === "status" || f === "issuedDate")) return;
        if (blank(there)) return;                   // nothing offered
        if (blank(here)) { fills[f] = there; return; }
        if (same(here, there)) return;

        out.flags.push({
          dealId: deal.id, client: deal.client || mapped.client,
          field: f, hub: here, allstar: there
        });
      });

      if (Object.keys(fills).length) {
        out.fill.push({ dealId: deal.id, client: deal.client || mapped.client, fields: fills });
      }
    });

    return out;
  }

  var api = {
    TERMINAL: TERMINAL,
    FIELDS: FIELDS,
    isTerminal: isTerminal,
    normName: normName,
    nameFits: nameFits,
    nameWords: nameWords,
    apNear: apNear,
    same: same,
    statusFrom: statusFrom,
    mapRecord: mapRecord,
    findDeal: findDeal,
    plan: plan
  };

  if (typeof globalThis !== "undefined") globalThis.AllStarMap = api;
  if (typeof module === "object" && module && module.exports) module.exports = api;
})();
