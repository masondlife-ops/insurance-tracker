/* Persistency: of the business that went in force, how much is still on the
   books. Derived from the deals, never stored, so it cannot drift from them.

   The denominator is policies that ACTUALLY WENT IN FORCE -- not everything
   written. A declined application never went on the books, so counting it as a
   lapse would punish underwriting outcomes as if they were client behaviour,
   and the number would stop meaning persistency. Submitted/Approved/Pending
   are the same: not yet in force, so not yet measurable. A cancellation in
   this book means the policy never took effect, so it leaves the measure for
   the same reason -- confirmed with Mason on 2026-12-03.

   Measured two ways, because they answer different questions. By COUNT is how
   many clients stayed. By PREMIUM (AP) is how much of the book stayed, and
   that is the one a carrier cares about -- one $10k policy lapsing moves AP
   persistency far more than it moves the count. Both are reported; neither is
   "the" answer. */
window.HubPersistency = (function () {
  /* On the books today. An Issued policy is assumed in force until something
     says otherwise, because that is how the book is kept. */
  var IN_FORCE = ["issued", "active"];
  /* Went in force, then came off.

     "Cancelled" is deliberately NOT here. In this book it means the policy
     never took effect -- so it never went on the books, and counting it as a
     lapse would punish business that was never there to keep. It leaves the
     measure entirely, the same way a declined application does.

     "Lapsed" is here even though the policy form does not offer it yet: a
     policy that falls off after the chargeback window is a real lapse and
     belongs in the denominator. Until that status exists the only honest home
     for one is Chargeback -- marking it Cancelled would quietly LIFT
     persistency, which is the one failure mode this metric must not have. */
  var LAPSED = ["chargeback", "lapsed"];

  function num(v) {
    if (v === "" || v == null) return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }
  function cents(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  function isoToday() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") +
           "-" + String(d.getDate()).padStart(2, "0");
  }
  function statusOf(d) {
    return String((d && d.status) || "").trim().toLowerCase();
  }

  /* Annual premium, falling back to twelve times the monthly when AP was never
     filled in -- the same rule the policy form derives it by, so an older deal
     with only a premium still carries its weight here instead of counting zero
     and quietly flattering the number. */
  function apOf(d) {
    var ap = num(d && d.ap);
    if (ap != null && ap > 0) return cents(ap);
    var m = num(d && d.monthly);
    return (m != null && m > 0) ? cents(m * 12) : 0;
  }

  /* The day it went in force. The issue date is the truth; the written date is
     a fallback for deals logged before that field existed, and it is close
     enough for a months-on-book figure. */
  function startOf(d) {
    var s = String((d && d.issuedDate) || "").slice(0, 10);
    if (s) return s;
    return String((d && d.date) || "").slice(0, 10);
  }
  /* The day it came off, where we know it. Only a chargeback carries a date;
     a cancellation has none, so its months on book stay unknown rather than
     being guessed at. */
  function endOf(d) {
    return String((d && d.cbDate) || "").slice(0, 10);
  }

  /* Whole months between two ISO dates, by the day of the month -- so a policy
     issued the 15th is one month old on the 15th, not on the 1st. */
  function monthsBetween(from, to) {
    var a = String(from || "").split("-"), b = String(to || "").split("-");
    if (a.length !== 3 || b.length !== 3) return null;
    var y1 = +a[0], m1 = +a[1], d1 = +a[2], y2 = +b[0], m2 = +b[1], d2 = +b[2];
    if (!isFinite(y1) || !isFinite(y2)) return null;
    var n = (y2 - y1) * 12 + (m2 - m1);
    if (d2 < d1) n -= 1;
    return n;
  }

  function classify(d) {
    var s = statusOf(d);
    if (IN_FORCE.indexOf(s) >= 0) return "in";
    if (LAPSED.indexOf(s) >= 0) return "off";
    return null;             // never went in force, or no status at all
  }

  /* Add `months` to an ISO date, clamped to the target month's last day. */
  function addMonths(iso, months) {
    var p = String(iso || "").split("-");
    if (p.length !== 3) return "";
    var y = +p[0], m = +p[1], day = +p[2];
    if (!isFinite(y) || !isFinite(m) || !isFinite(day)) return "";
    var total = (y * 12) + (m - 1) + months;
    var ny = Math.floor(total / 12), nm = (total % 12) + 1;
    var last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
    return ny + "-" + String(nm).padStart(2, "0") + "-" +
           String(Math.min(day, last)).padStart(2, "0");
  }

  /* The headline. `asOf` keeps the figure reproducible: the same book read on
     the same date gives the same number, which is what makes it checkable
     against a carrier's own persistency report. */
  function build(deals, asOf) {
    var today = String(asOf || "").slice(0, 10) || isoToday();
    var inForce = [], off = [];

    (deals || []).forEach(function (d) {
      var k = classify(d);
      if (!k) return;
      var start = startOf(d);
      var row = {
        id: (d && d.id) || "", carrier: (d && d.carrier) || "",
        status: (d && d.status) || "", ap: apOf(d),
        start: start, end: k === "off" ? endOf(d) : "",
        months: null
      };
      /* Months on book: to the lapse date for one that came off, to today for
         one still running. */
      var to = k === "off" ? row.end : today;
      row.months = to ? monthsBetween(start, to) : null;
      if (row.months != null && row.months < 0) row.months = null;
      (k === "in" ? inForce : off).push(row);
    });

    var nIn = inForce.length, nOff = off.length, nAll = nIn + nOff;
    var apIn = cents(inForce.reduce(function (t, r) { return t + r.ap; }, 0));
    var apOff = cents(off.reduce(function (t, r) { return t + r.ap; }, 0));
    var apAll = cents(apIn + apOff);

    off.sort(function (a, b) { return b.ap - a.ap; });

    /* A policy is only countable toward 13-month persistency once it has had
       the chance to reach 13 months. Reporting the measure before any policy
       is old enough would be meaningless, so it reports null and says when the
       first one gets there instead. */
    var eligible = [], eligibleIn = 0, firstDue = "";
    inForce.concat(off).forEach(function (r) {
      if (!r.start) return;
      var due = addMonths(r.start, 13);
      if (due && due <= today) {
        eligible.push(r);
        /* Still on at 13 months: in force now, or came off at or after 13. */
        if (!r.end || monthsBetween(r.start, r.end) >= 13) eligibleIn += 1;
      } else if (due && (!firstDue || due < firstDue)) {
        firstDue = due;
      }
    });

    return {
      asOf: today,
      count: nAll, inForceCount: nIn, lapsedCount: nOff,
      ap: apAll, inForceAp: apIn, lapsedAp: apOff,
      /* null, not zero, when there is nothing to measure -- an empty book has
         no persistency, and showing 0% would read as a book that all lapsed. */
      byCount: nAll ? nIn / nAll : null,
      byAp: apAll > 0 ? apIn / apAll : null,
      lapsed: off,
      inForce: inForce,
      thirteen: {
        eligible: eligible.length,
        stayed: eligibleIn,
        rate: eligible.length ? eligibleIn / eligible.length : null,
        firstDue: firstDue
      }
    };
  }

  return {
    build: build, apOf: apOf, startOf: startOf, classify: classify,
    monthsBetween: monthsBetween, addMonths: addMonths,
    IN_FORCE: IN_FORCE, LAPSED: LAPSED
  };
})();
