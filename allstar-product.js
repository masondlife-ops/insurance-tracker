/* ============================================================================
   allstar-product.js -- working out which product All Star meant.

   All Star's quote screen has a product picker, and their API does not return
   what was picked. It returns the consequence: product_comp_pct, the comp rate
   for that product at this agent's contract level.

   The comp guide maps the other way -- product to rate, per level -- so the
   rate can name the product. On the two deals that could be checked when this
   was written it was exact, age band included:

     Americo @ 75%    -> Eagle Premier
     Ethos   @ 39.5%  -> TruStage Advantage WL - Age 20-59, 80+

   THIS IS AN INFERENCE, NOT A FACT ALL STAR REPORTED, and it is used on NEW
   deals only. It is never written over a deal the hub already has, even a
   blank field, because a blank is not always an absence: Franklin's
   commission was hand-written to net off an Americo state appointment fee,
   with no product set. A rate lookup would have confidently filled in a
   product implying a different commission and buried a deliberate adjustment.

   Two products on one rate means no answer. Ethos alone has three pairs
   sharing a rate at level 80, so guessing between them would be wrong about
   as often as right -- and a wrong product is worse than a blank one, because
   a blank gets filled in and a wrong one gets trusted.
   ========================================================================== */
(function () {
  "use strict";

  function norm(s) { return String(s == null ? "" : s).trim().toLowerCase(); }

  /* Which products of this carrier pay exactly this rate at this level.
     levels/carriers are the comp guide's own tables, passed in rather than
     reached for, so this is testable without loading it. */
  function match(opts) {
    opts = opts || {};
    var levels = opts.levels || [];
    var carriers = opts.carriers || {};
    var level = opts.level, carrier = opts.carrier, pct = opts.pct;

    if (level == null || level === "") return [];
    if (pct == null || pct === "" || isNaN(Number(pct))) return [];

    var idx = levels.indexOf(Number(level));
    if (idx < 0) idx = levels.map(String).indexOf(String(level));
    if (idx < 0) return [];

    var key = null, want = norm(carrier);
    if (!want) return [];
    Object.keys(carriers).forEach(function (name) { if (norm(name) === want) key = name; });
    if (!key) return [];

    var products = (carriers[key] || {}).products || {};
    var hits = [];
    Object.keys(products).forEach(function (p) {
      var row = products[p] || [];
      var rate = Number(row[idx]);
      if (isFinite(rate) && Math.abs(rate - Number(pct)) < 0.001) hits.push(p);
    });
    return hits;
  }

  /* The product name, or "" when there is not exactly one answer. */
  function nameFor(opts) {
    var hits = match(opts);
    return hits.length === 1 ? hits[0] : "";
  }

  /* Read the comp guide off the page, so callers do not each reach for it. */
  function fromPage(level, carrier, pct, global) {
    var g = global || (typeof window !== "undefined" ? window : globalThis);
    if (!g || !g.COMP_LEVELS || !g.COMP_CARRIERS) return "";
    return nameFor({ levels: g.COMP_LEVELS, carriers: g.COMP_CARRIERS,
                     level: level, carrier: carrier, pct: pct });
  }

  var api = { match: match, nameFor: nameFor, fromPage: fromPage };
  if (typeof globalThis !== "undefined") globalThis.AllStarProduct = api;
  if (typeof module === "object" && module && module.exports) module.exports = api;
})();
