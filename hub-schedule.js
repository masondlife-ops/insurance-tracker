/* ============================================================================
   hub-schedule.js -- when a policy's commission actually arrives.

   A deal has never been one payment. The advance is nine months of commission
   paid at once, which leaves months ten, eleven and twelve of the first year
   to pay as the client pays. And a policy written paid-as-earned has no
   advance at all: twelve monthly payments, starting at issue.

   Until now the app held a single `com` figure on the deal and booked it in
   the month the policy issued, so the back end simply didn't exist -- money
   that arrives months later was money the P&L never knew about.

   The useful property of the two shapes is that they add up to the same place:

     advanced     advance (9 months) + 3 monthly payments = 12 months
     as earned    12 monthly payments                     = 12 months

   Same first-year commission, different timing. So switching a deal between
   them moves money between months without inventing or destroying any.

   Deliberately stops at twelve months. Renewals pay at a fraction of the
   first-year rate and those rates aren't in the comp guide, so projecting them
   would be guesswork dressed up as a forecast.

   Derived, never stored -- the same choice policy-type.js and hub-debt.js
   make. Correct a commission or an issue date and every payment after it moves
   with it, rather than leaving a stored schedule that no longer matches the
   deal it came from.

   Pure functions. No DOM, no store, no formatting.
   ========================================================================== */
(function (global) {
  "use strict";

  var ADVANCE_MONTHS = 9;
  var YEAR_MONTHS = 12;

  function num(v) {
    if (v === "" || v == null) return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  /* Add months to a YYYY-MM-DD, keeping the day where the target month has it.
     The 31st plus one month lands on the 30th rather than skidding into the
     month after, which is what a carrier's own billing does. */
  function addMonths(iso, n) {
    var p = String(iso || "").slice(0, 10).split("-");
    if (p.length !== 3) return "";
    var y = parseInt(p[0], 10), m = parseInt(p[1], 10) - 1, d = parseInt(p[2], 10);
    if (!isFinite(y) || !isFinite(m) || !isFinite(d)) return "";
    m += n;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    if (d > last) d = last;
    return y + "-" + String(m + 1).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  }

  function isEarned(d) { return !!(d && d.payAs === "earned"); }

  /* ------------------------------------------------------------------------
     One month of first-year commission.

     For an advanced deal this is worked out from the deal's own numbers rather
     than from the comp guide: the advance is nine months, so a month is a
     ninth of it. That matters because it honours a commission typed by hand --
     price a deal yourself and the back end follows what you entered, not what
     the guide would have said.

     comBalance is added back first. It is the part of the advance the $2,500
     cap held back, so leaving it out would make a big capped case look like it
     earns less per month than a small one.

     A paid-as-earned deal has no advance to divide, so it carries the monthly
     figure itself.
     ---------------------------------------------------------------------- */
  function monthly(d) {
    if (!d) return 0;
    if (isEarned(d)) return Math.abs(num(d.comMonthly) || 0);
    var full = (num(d.com) || 0) + (num(d.comBalance) || 0);
    return full > 0 ? full / ADVANCE_MONTHS : 0;
  }

  /* First-year commission in total, however it is paid. */
  function firstYear(d) {
    if (!d) return 0;
    if (isEarned(d)) return monthly(d) * YEAR_MONTHS;
    return (num(d.com) || 0) + (num(d.comBalance) || 0) + monthly(d) * (YEAR_MONTHS - ADVANCE_MONTHS);
  }

  function startOf(d) {
    return String((d && (d.issuedDate || d.date)) || "").slice(0, 10);
  }

  /* ------------------------------------------------------------------------
     Which day of the month the carrier actually pays.

     The schedule used to assume payments land on the same day of the month the
     policy issued, which is a guess: a policy issued on the 1st can pay on the
     7th, and then every scheduled date is wrong by a week. Near a month
     boundary that is not cosmetic -- it moves a payment into the wrong month,
     and with a chargeback on the pool it changes how much has been withheld
     today, which is the number you reconcile against a statement.

     So the deal may carry its own payDay. Unset, it falls back to the issue
     day, which is what every existing deal already assumed.
     ---------------------------------------------------------------------- */
  function payDayOf(d) {
    var p = num(d && d.payDay);
    if (p == null) return null;
    p = Math.round(p);
    return (p >= 1 && p <= 31) ? p : null;
  }

  /* Move a date to a given day of its own month, clamped to the month's
     length -- the 31st in February is the 28th, same as the carrier's billing. */
  function onDay(iso, day) {
    var p = String(iso || "").split("-");
    if (p.length !== 3) return iso;
    var y = parseInt(p[0], 10), m = parseInt(p[1], 10);
    if (!isFinite(y) || !isFinite(m)) return iso;
    var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return p[0] + "-" + p[1] + "-" + String(Math.min(day, last)).padStart(2, "0");
  }

  /* ------------------------------------------------------------------------
     payments(deal) -> every commission payment this policy produces.

       { id, date, ym, amount, kind, dealId }

     kinds:
       advance   the nine months paid up front, on the issue date
       backend   months ten to twelve, as the client pays
       earned    a monthly payment on a policy written with no advance

     A policy that charged back stops paying from the chargeback date. The
     advance it already received is left alone -- that money arrived, and
     hub-debt.js handles what is owed because of it. What must not survive is
     the back end: a lapsed policy has no months ten to twelve, and forecasting
     them would be money from a dead policy.

     Declined and cancelled policies produce nothing at all.
     ---------------------------------------------------------------------- */
  function payments(d) {
    if (!d) return [];
    if (d.status !== "Issued" && d.status !== "Chargeback") return [];

    var start = startOf(d);
    if (!start) return [];

    var id = d.id || "";
    var out = [];
    var m = monthly(d);
    var pd = payDayOf(d);
    // Every scheduled payment lands on the pay day; the advance does not,
    // because it is paid when the policy issues rather than on a cycle.
    function sched(n) {
      var date = addMonths(start, n);
      return (date && pd) ? onDay(date, pd) : date;
    }

    if (isEarned(d)) {
      if (m > 0) {
        for (var i = 0; i < YEAR_MONTHS; i++) {
          var date = sched(i);
          if (!date) break;
          out.push({ id: "pe:" + id + ":" + i, dealId: id, date: date,
                     ym: date.slice(0, 7), amount: m, kind: "earned" });
        }
      }
    } else {
      var adv = num(d.com) || 0;
      if (adv > 0) {
        out.push({ id: "pa:" + id, dealId: id, date: start,
                   ym: start.slice(0, 7), amount: adv, kind: "advance" });
      }
      if (m > 0) {
        for (var k = ADVANCE_MONTHS; k < YEAR_MONTHS; k++) {
          var bd = sched(k);
          if (!bd) break;
          out.push({ id: "pb:" + id + ":" + k, dealId: id, date: bd,
                     ym: bd.slice(0, 7), amount: m, kind: "backend" });
        }
      }

      /* The part of the advance the $2,500 cap held back. It is still owed and
         still arrives -- the carrier pays the cap now and the rest once the
         advance has been earned back -- so leaving it out of the schedule
         would make a big case forecast short by real money.

         WHEN it arrives, per Mason (2026-12-03): the advance is paid down by
         the premium the client pays, and the held-back part starts being
         released once the premium paid adds up to the advance. From there it
         is spread over what is left of the advance period, finishing as the
         back ends begin. So nothing arrives before that month -- which is what
         this used to get wrong, and it was overstating his early months.

         Still worth checking against a statement, because "adds up to" could
         mean premium dollars (what his words say, and what this does) or the
         commission those premiums earn, which is the same shape two or three
         months later. If a statement says otherwise, the fix is the `earned`
         line below: multiply the premium by the commission rate.

         Shown as its own kind so it reads as what it is rather than hiding
         inside the back end. */
      var bal = num(d.comBalance) || 0;
      if (bal > 0) {
        var prem = num(d.monthly) || 0;        // the client's monthly premium
        if (prem > 0 && adv > 0) {
          /* Premiums land from the issue date, so payment n arrives n-1 months
             in. Math.ceil, not round: the advance is not square until the
             premium that crosses it has actually been received. */
          var n = Math.ceil(adv / prem);
          var at = Math.max(n - 1, 0);
          /* From that month the held-back part is released over what is left
             of the advance period -- it does not arrive in one lump, and it is
             finished by the time the back ends start. Clamped to at least one
             payment for the case where the advance earns back late. */
          var last = ADVANCE_MONTHS - 1;
          if (at > last) at = Math.min(at, YEAR_MONTHS - 1);
          var span = Math.max(last - at + 1, 1);
          var each = bal / span;
          for (var b = 0; b < span; b++) {
            var ld = sched(at + b);
            if (!ld) break;
            out.push({ id: "pl:" + id + ":" + (at + b), dealId: id, date: ld,
                       ym: ld.slice(0, 7), amount: each, kind: "balance" });
          }
        } else {
          /* No premium recorded, so there is nothing to earn the advance back
             against. Fall back to the old even spread rather than inventing a
             release date -- it keeps the total right, which matters more. */
          var each = bal / ADVANCE_MONTHS;
          for (var b = 1; b <= ADVANCE_MONTHS; b++) {
            var ld = sched(b);
            if (!ld) break;
            out.push({ id: "pl:" + id + ":" + b, dealId: id, date: ld,
                       ym: ld.slice(0, 7), amount: each, kind: "balance" });
          }
        }
      }
    }

    // Everything from the chargeback onward stops arriving.
    var cut = d.status === "Chargeback" ? String(d.cbDate || "").slice(0, 10) : "";
    if (cut) out = out.filter(function (p) { return p.date < cut; });

    return out;
  }

  /* Every payment across a book, flattened. */
  function all(deals) {
    var out = [];
    (deals || []).forEach(function (d) {
      payments(d).forEach(function (p) { out.push(p); });
    });
    return out;
  }

  /* What is still to come after a given day -- the forecast, in other words. */
  function upcoming(deals, fromIso) {
    var from = String(fromIso || "").slice(0, 10);
    return all(deals).filter(function (p) { return !from || p.date >= from; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }

  global.HubSchedule = {
    ADVANCE_MONTHS: ADVANCE_MONTHS,
    YEAR_MONTHS: YEAR_MONTHS,
    addMonths: addMonths,
    onDay: onDay,
    payDayOf: payDayOf,
    isEarned: isEarned,
    monthly: monthly,
    firstYear: firstYear,
    payments: payments,
    all: all,
    upcoming: upcoming
  };
})(window);
