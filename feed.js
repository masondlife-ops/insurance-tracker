/* ============================================================================
   feed.js -- what the calendar endpoint actually decides.

   Split out from the Deno function on purpose. The function itself is now a
   dozen lines of plumbing -- read the request, talk to Supabase, write the
   response -- and everything that could be wrong is in here, where it can be
   tested in Node without a server, a database or a container.

   What could be wrong matters more than usual: this endpoint has no session
   and no cookie. The token in the URL is the only thing standing between a
   request and one agent's follow-ups, so the checks below are the whole of
   the security, and they are written to fail closed.
   ========================================================================== */
(function () {
  "use strict";

  /* A real token is 43 characters of base64url from 32 random bytes. Nothing
     shorter is even looked up -- without this a blank ?t= could match a row
     whose token has never been set. */
  var MIN_TOKEN = 32;

  var PREF_TOKEN = "calendarToken";
  var PREF_RULES = "autoRules";
  var PREF_ALARM = "calendarAlarm";       // minutes before the day, 0 for none

  /* How far back the calendar reaches. Every deal ever written schedules a
     packet check-in fourteen days on, so a book going back to February carries
     the best part of a hundred of them, nearly all long dealt with. A month of
     history catches one you missed last week without burying the year. */
  var LOOK_BACK_DAYS = 30;

  var CAL_NAME = "Agent Hub follow-ups";

  /* 404 rather than 401 on a bad token, so the endpoint never confirms that a
     token nearly worked, and the same 404 whether the token is too short,
     unknown or missing. */
  function notFound() {
    return {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      body: "Not found\n"
    };
  }
  function unavailable() {
    return {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      body: "Temporarily unavailable\n"
    };
  }

  function tokenFrom(urlString) {
    var q = String(urlString || "");
    var at = q.indexOf("?");
    if (at < 0) return "";
    var params = q.slice(at + 1).split("&");
    for (var i = 0; i < params.length; i++) {
      var eq = params[i].indexOf("=");
      var k = eq < 0 ? params[i] : params[i].slice(0, eq);
      if (decodeURIComponent(k) !== "t") continue;
      try { return decodeURIComponent((eq < 0 ? "" : params[i].slice(eq + 1)).replace(/\+/g, " ")).trim(); }
      catch (e) { return ""; }
    }
    return "";
  }

  /* opts:
       url      the request URL, token and all
       method   GET or HEAD; anything else is refused
       db       { findUserByToken(token), readState(userId) }, both promises
       deps     { rules, types, ics } -- the shared modules. Optional: they
                default to the globals the files set when they load, which is
                how the Deno function gets them. The tests pass them in so
                they can watch what they are handed.

                Defaulted rather than required on purpose. They were required
                once, the function did not pass them, and every unit test
                still passed because every test passed them -- the only thing
                that found it was pulling the feed for real.
       now      override today, for the tests

     Returns { status, headers, body }. */
  function handle(opts) {
    opts = opts || {};
    var deps = opts.deps || {};
    var G = typeof globalThis !== "undefined" ? globalThis : {};
    var FR = deps.rules || G.FollowupRules;
    var ICS = deps.ics || G.HubIcs;
    var PT = deps.types || G.PolicyType;

    var method = String(opts.method || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      return Promise.resolve({
        status: 405,
        headers: { "content-type": "text/plain; charset=utf-8", allow: "GET, HEAD" },
        body: "Method not allowed\n"
      });
    }

    var token = tokenFrom(opts.url);
    if (token.length < MIN_TOKEN) return Promise.resolve(notFound());

    /* Checked here rather than left to blow up mid-request: without these
       there is nothing to build a calendar out of, and a 503 that says so in
       the log beats a stack trace. */
    if (!FR || !ICS) {
      console.error("calendar feed: the shared modules did not load");
      return Promise.resolve(unavailable());
    }

    return Promise.resolve(opts.db.findUserByToken(token)).then(function (found) {
      /* found is { userId, prefs } or null. Two matches would mean two agents
         share a token, which cannot happen by accident, so the db layer is
         told to return null rather than guess between them. */
      if (!found || !found.userId) return notFound();

      return Promise.resolve(opts.db.readState(found.userId)).then(function (state) {
        state = state || {};
        var prefs = found.prefs || {};

        var items = FR.calendarItems({
          deals: state.deals || [],
          saved: state.events || [],
          rules: prefs[PREF_RULES] == null ? null : prefs[PREF_RULES],
          from: FR.daysBefore(LOOK_BACK_DAYS, opts.now),
          typeOf: function (d) { return PT ? PT.forDeal(d) : (d && d.type) || null; }
        });

        var alarm = Number(prefs[PREF_ALARM]);
        var body = ICS.build({
          events: items,
          name: CAL_NAME,
          alarm: isFinite(alarm) && alarm > 0 ? alarm : 0,
          now: opts.now ? new Date(String(opts.now) + "T12:00:00Z") : undefined
        });

        return {
          status: 200,
          headers: {
            "content-type": "text/calendar; charset=utf-8",
            "content-disposition": 'inline; filename="agent-hub-followups.ics"',
            /* Short, so a corrected date shows up soon, but not zero: Google
               re-reads when it likes and there is no point serving this
               uncached to whatever else has followed the link. */
            "cache-control": "private, max-age=600",
            /* The URL is a secret. Keep it out of referrers and out of any
               index that stumbles across it. */
            "referrer-policy": "no-referrer",
            "x-robots-tag": "noindex, nofollow"
          },
          body: method === "HEAD" ? "" : body
        };
      });
    }).catch(function (err) {
      /* A database failure is not a bad token. Say so with a 503, so a
         calendar retries instead of dropping the subscription -- and log the
         message, never the token.

         .catch at the end of the chain rather than a second argument to the
         first .then, which would only have covered the token lookup: a
         failure on the read after it escaped and crashed the function. */
      console.error("calendar feed: " + (err && err.message ? err.message : "read failed"));
      return unavailable();
    });
  }

  var api = {
    handle: handle,
    tokenFrom: tokenFrom,
    MIN_TOKEN: MIN_TOKEN,
    LOOK_BACK_DAYS: LOOK_BACK_DAYS,
    PREF_TOKEN: PREF_TOKEN,
    PREF_RULES: PREF_RULES,
    PREF_ALARM: PREF_ALARM,
    CAL_NAME: CAL_NAME
  };
  if (typeof globalThis !== "undefined") globalThis.HubFeed = api;
  if (typeof module === "object" && module && module.exports) module.exports = api;
})();
