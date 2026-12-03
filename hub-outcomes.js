/* ===========================================================================
   Call-outcome funnel definition.

   The six core outcomes are fixed: they're what gets published to team_summary
   and rolled up on the agency/owner side, so every agent has to report the same
   things or the leaderboard stops comparing like with like.

   Custom steps of your own used to be supported here and were editable from
   the settings panel. Mason had them removed (2026-12-03), so the funnel is
   the six core outcomes and nothing else. A `custom` list is still exported,
   always empty, so any caller that asks for one still gets an array.

   Everything downstream (chip implications, tile list, conversion-rate pairs,
   CSV columns) is derived from here rather than hardcoded, so adding a step
   doesn't mean touching six other places.
   =========================================================================== */
(function (global) {
  "use strict";

  // chain:true means it's a step in the main funnel (each implies all the ones
  // before it). appointment sits off to the side -- you can set an appointment
  // without having presented -- so it only implies a pickup.
  var CORE = [
    { key: "pickup",       label: "Pickups",          chipLabel: "Pickup",          short: "Pickup",       chain: true },
    { key: "conv2",        label: "Convos 2+ min",    chipLabel: "2+ min",          short: "2+ min",       chain: true },
    { key: "conv5",        label: "Convos 5+ min",    chipLabel: "5+ min",          short: "5+ min",       chain: true },
    { key: "appointment",  label: "Appointments set", chipLabel: "Appointment set", short: "appointment",  chain: false },
    { key: "presentation", label: "Presentations",    chipLabel: "Presentation",    short: "presentation", chain: true },
    { key: "sold",         label: "Sold deals",       chipLabel: "Sold",            short: "sold",         chain: true }
  ];

  var CORE_KEYS = CORE.map(function (m) { return m.key; });
  function coreByKey(k) {
    for (var i = 0; i < CORE.length; i++) if (CORE[i].key === k) return CORE[i];
    return null;
  }

  /* The main funnel, in order. */
  function chain() {
    return CORE.filter(function (m) { return m.chain; });
  }

  /* Display order for chips and tiles: the chain, with appointment restored to
     its usual spot just ahead of presentation. */
  function metrics() {
    var c = chain();
    var appt = coreByKey("appointment");
    var idx = -1;
    for (var i = 0; i < c.length; i++) if (c[i].key === "presentation") { idx = i; break; }
    var out = c.slice();
    if (idx > -1) out.splice(idx, 0, appt); else out.push(appt);
    return out;
  }

  /* key -> every shallower outcome it necessarily included, so checking a step
     ticks everything beneath it and unchecking a step clears everything above. */
  function implies() {
    var c = chain(), map = {}, seen = [];
    c.forEach(function (m) {
      if (seen.length) map[m.key] = seen.slice().reverse();
      seen.push(m.key);
    });
    map.appointment = ["pickup"];
    return map;
  }

  function cap(s) { return String(s).charAt(0).toUpperCase() + String(s).slice(1); }

  /* Every consecutive funnel-step pair, as {label, from, to}. The presentation->sold
     pair is skipped since that link is already shown as "Close rate" -- but a custom
     step inserted between them, or after sold, still gets its own pair either side.
     A custom step with inRates:false is still tracked (chip, tile, CSV) but dropped
     from this list -- the pairing bridges straight over it, so excluding "10+ min"
     from rates turns conv5->10min->presentation back into a plain conv5->presentation. */
  function ratePairs() {
    var c = chain().filter(function (m) { return !m.custom || m.inRates; });
    var pairs = [];
    for (var i = 0; i < c.length - 1; i++) {
      var a = c[i], b = c[i + 1];
      if (a.key === "presentation" && b.key === "sold") continue;
      pairs.push({ label: cap(a.short) + " to " + b.short, from: a.key, to: b.key });
    }
    return pairs;
  }

  global.HubOutcomes = {
    CORE: CORE,
    CORE_KEYS: CORE_KEYS,
    anchorLabel: function (k) { var m = coreByKey(k); return m ? m.chipLabel : k; },
    chain: chain,
    metrics: metrics,
    implies: implies,
    ratePairs: ratePairs,
    /* Always empty now. Kept so a caller that asks still gets an array back
       instead of tripping over undefined. */
    custom: function () { return []; }
  };
})(window);
