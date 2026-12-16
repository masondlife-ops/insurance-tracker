/* ============================================================================
   ics.js -- turning follow-ups into a calendar file.

   One function: take the follow-ups FollowupRules produced and return the text
   of an .ics file. Nothing else -- no network, no database, no dates of its
   own beyond the timestamp every calendar file has to carry. The feed hands it
   events and serves what comes back.

   Why a subscription and not an export: an export is a snapshot. Log a deal
   tomorrow and you would have to export and import again, and correcting an
   effective date would leave the old follow-up sitting in the calendar for
   ever. A subscribed calendar re-reads the feed on its own, so the diary
   follows the deals.

   The one thing it cannot do is work backwards. Ticking a follow-up off in
   Google Calendar does not mark it done in the hub -- a subscribed calendar is
   read-only, by Google's design, not by a choice made here.

   Loads the same three ways as followup-rules.js (browser global, Node
   require, Deno import) and for the same reason.
   ========================================================================== */
(function () {
  "use strict";

  var HOST = "insuranceportal.pages.dev";

  /* RFC 5545 section 3.3.11: backslash, semicolon and comma carry meaning
     inside a property value, and a newline has to be written as \n. Order
     matters -- the backslash has to go first or it escapes the escapes. */
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/\\/g, "\\\\")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,")
      .replace(/\r?\n/g, "\\n");
  }

  /* Lines are folded at 75 octets, not 75 characters, and the continuation
     begins with a single space. Counted in UTF-8 bytes so a name with an
     accent in it cannot push a line over and break the file. */
  var ENC = typeof TextEncoder === "function" ? new TextEncoder() : null;
  function byteLen(ch) {
    if (ENC) return ENC.encode(ch).length;
    var c = ch.codePointAt(0);
    return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  function fold(line) {
    /* 75 octets on the first line. A continuation begins with a single space,
       which counts towards the 75, so it gets 74 of its own. */
    var chars = [], out = [], run = 0, limit = 75;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      var n = byteLen(ch);
      if (run + n > limit) { out.push(chars.join("")); chars = []; run = 0; limit = 74; }
      chars.push(ch); run += n;
    }
    out.push(chars.join(""));
    return out.join("\r\n ");
  }

  function pad(n) { return String(n).padStart(2, "0"); }

  /* YYYY-MM-DD as a calendar date, which is what an all-day event wants: no
     time, no zone, so a follow-up does not slide a day for anyone. */
  function dateOnly(ds) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ds || ""));
    return m ? m[1] + m[2] + m[3] : null;
  }
  /* The day after, which is what DTEND has to be: the end of an all-day event
     is exclusive. Done by hand rather than with Date so no timezone is
     involved at any point. */
  function nextDay(ds) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ds || ""));
    if (!m) return null;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + 1));
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate());
  }
  function stamp(when) {
    var d = when instanceof Date ? when : new Date();
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) +
           "T" + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + "Z";
  }

  /* A calendar entry's title. "Policy packet -- Jane Smith" reads better in a
     month view than either half on its own, and the client's name is the part
     you need to recognise it. */
  function title(e) {
    var parts = [e.type || "Follow-up"];
    if (e.client) parts.push(e.client);
    return parts.join(" — ");
  }

  /* The UID has to be stable across reads, or every refresh would add a second
     copy instead of updating the one that is there. The follow-up's own id is
     already stable and already unique per deal and rule, so it is the UID. */
  function uid(e) {
    return String(e.id || "").replace(/[^\w:.\-]/g, "_") + "@" + HOST;
  }

  /* opts:
       events    follow-ups, as FollowupRules.events returns them
       name      what the calendar is called once subscribed
       now       override the timestamp, for the tests
       alarm     minutes before 9am on the day to remind, or 0 for none

     Items with no usable date are dropped rather than guessed at, and so are
     ones already done or dismissed: the calendar carries what is outstanding.
     Duplicate ids keep the first, since a saved record beats its automatic
     twin and the caller puts saved ones first. */
  function build(opts) {
    opts = opts || {};
    var now = stamp(opts.now);
    var seen = {};
    var body = [];

    (opts.events || []).forEach(function (e) {
      if (!e || e.done || e.dismissed) return;
      var start = dateOnly(e.date);
      if (!start) return;
      var id = uid(e);
      if (seen[id]) return;
      seen[id] = 1;

      var desc = [];
      if (e.note) desc.push(e.note);
      /* Name the date it was counted from, not "effective" for everything --
         the packet counts from the day the policy was written, and saying
         otherwise sends you looking for an issue date that explains nothing. */
      if (e.auto) {
        desc.push(e.from === "written"
          ? "Scheduled automatically from the day the policy was written."
          : "Scheduled automatically from the policy's effective date.");
      }
      desc.push("Tick it off in the hub: https://" + HOST + "/dashboard.html");

      body.push("BEGIN:VEVENT");
      body.push("UID:" + id);
      body.push("DTSTAMP:" + now);
      body.push("DTSTART;VALUE=DATE:" + start);
      body.push("DTEND;VALUE=DATE:" + nextDay(e.date));
      body.push(fold("SUMMARY:" + esc(title(e))));
      if (desc.length) body.push(fold("DESCRIPTION:" + esc(desc.join("\n"))));
      if (e.client) body.push(fold("X-HUB-CLIENT:" + esc(e.client)));
      body.push("TRANSP:TRANSPARENT");       // a follow-up does not make you busy
      body.push("CATEGORIES:Follow-up");
      if (opts.alarm) {
        /* Apple Calendar honours this on a subscribed calendar. Google ignores
           it and uses whatever notification you set on the calendar itself,
           which is why the setup note tells you to set one. */
        body.push("BEGIN:VALARM");
        body.push("ACTION:DISPLAY");
        body.push(fold("DESCRIPTION:" + esc(title(e))));
        body.push("TRIGGER;RELATED=START:-PT" + Math.round(opts.alarm) + "M");
        body.push("END:VALARM");
      }
      body.push("END:VEVENT");
    });

    var out = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Agent Hub//Follow-ups//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      fold("X-WR-CALNAME:" + esc(opts.name || "Agent Hub follow-ups")),
      fold("NAME:" + esc(opts.name || "Agent Hub follow-ups")),
      /* Both spellings on purpose: REFRESH-INTERVAL is the standard one and
         X-PUBLISHED-TTL is what Google and Outlook actually read. Neither is a
         promise -- Google re-reads a subscribed feed when it feels like it,
         often only every few hours. */
      "REFRESH-INTERVAL;VALUE=DURATION:PT2H",
      "X-PUBLISHED-TTL:PT2H"
    ].concat(body, ["END:VCALENDAR"]);

    return out.join("\r\n") + "\r\n";
  }

  var api = { build: build, esc: esc, fold: fold, dateOnly: dateOnly, nextDay: nextDay, uid: uid, title: title };
  if (typeof globalThis !== "undefined") globalThis.HubIcs = api;
  if (typeof module === "object" && module && module.exports) module.exports = api;
})();
