/* ============================================================================
   carrier-alias.js -- one carrier, many spellings, one comp guide key.

   The comp guide is keyed by carrier name, so a deal whose carrier does not
   match a key exactly gets no commission calculation and no product list --
   it fails silently, which is the worst way for it to fail. And the names
   drift, because they come from three places: typed into the hub by hand,
   typed into All Star by hand, and the comp guide's own printed spellings.

   Three books between them carry 22 spellings for 17 carriers. "MOO" and
   "Mutual of Omaha" are one company. So are "American-Amicable", "AMAM" and
   "American Amicable"; "Corebridge Financial" and "Corebridge"; "National
   Life Group" and "NLG".

   WHAT THIS DOES NOT DO: invent a carrier. If the guide has no entry for a
   company, no alias can conjure its rates, and saying "close enough" would
   price a deal off the wrong table -- far worse than leaving it blank. Those
   names resolve to "" and the caller leaves the field alone.

   Resolution runs in three steps, cheapest first:
     1. the name, matched case-insensitively against the guide's own keys
     2. the name normalised -- punctuation, spacing and a trailing
        parenthetical dropped -- matched the same way
     3. the alias table below, which is only for abbreviations and renames
        that normalising cannot reach
   ========================================================================== */
(function () {
  "use strict";

  /* Only where normalising genuinely cannot get there: an abbreviation, or a
     company trading under a longer name than the guide prints. Every entry is
     a carrier the guide actually has -- an alias to a missing carrier would
     be a lie that silently prices a deal off another company's table. */
  var ALIAS = {
    "moo": "Mutual of Omaha",
    "mutual of omaha life": "Mutual of Omaha",
    "amam": "American Amicable",
    "am am": "American Amicable",
    "american amicable life": "American Amicable",
    "uhl": "United Home Life",
    "united home life insurance": "United Home Life",
    "nlg": "NLG",
    "national life group": "NLG",
    "corebridge financial": "Corebridge",
    "aig": "Corebridge",                 // Corebridge is AIG's life arm, renamed 2022
    "transamerica life": "Transamerica",
    "royal neighbors of america": "Royal Neighbors",
    "foresters financial": "Foresters",
    "instabrain life": "InstaBrain"
  };

  function norm(s) {
    return String(s || "")
      .replace(/\([^)]*\)/g, " ")               // "American Home Life (AHL)"
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")              // "American-Amicable"
      .replace(/\b(insurance|company|co|inc|llc|group|usa)\b/g, " ")
      .trim()
      .replace(/\s+/g, " ");
  }

  /* The guide's own key for this carrier, or "" if the guide does not carry
     the company at all. `carriers` is the comp guide's table, passed in so
     this file never reaches for a global and stays testable. */
  function canonical(name, carriers) {
    if (!name || !carriers) return "";
    var keys = Object.keys(carriers);
    var raw = String(name).trim().toLowerCase();
    var i;

    for (i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === raw) return keys[i];
    }

    var n = norm(name);
    if (!n) return "";
    for (i = 0; i < keys.length; i++) {
      if (norm(keys[i]) === n) return keys[i];
    }

    var aliased = ALIAS[n] || ALIAS[raw];
    if (!aliased) return "";
    /* The alias has to land on a carrier the guide really has. If the guide
       is edited and an entry is renamed, this returns "" rather than a key
       nothing can look up. */
    for (i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === aliased.toLowerCase()) return keys[i];
    }
    return "";
  }

  /* Convenience for the browser, where the guide is already on the page. */
  function fromPage(name, global) {
    var g = global || (typeof window !== "undefined" ? window : globalThis);
    return canonical(name, (g && g.COMP_CARRIERS) || null);
  }

  var api = { ALIAS: ALIAS, norm: norm, canonical: canonical, fromPage: fromPage };

  if (typeof globalThis !== "undefined") globalThis.CarrierAlias = api;
  if (typeof module === "object" && module && module.exports) module.exports = api;
})();
