/* ============================================================================
   hub-debt.js -- carrier debt, and what a commission actually pays out.

   The thing this models: commission is advanced, so when a policy lapses early
   the carrier claws back what it hasn't earned. That clawback doesn't arrive as
   an invoice -- it sits as a negative balance against your agent number with
   THAT carrier, and the carrier simply withholds your next commissions until
   it's square. Write $1,050 on a carrier you owe $1,000 and your statement
   shows $50.

   Two measures, deliberately kept apart:

     Commission earned   -- production. A charged-back deal earns $0; that's
                            where the loss is booked, and pnl.html has always
                            done it. Nothing here touches that.
     Net payout          -- cash. What the carrier actually releases once the
                            outstanding balance is written through.

   They are the same loss seen twice, so they must never be summed. If you add
   a carrier's debt to a P&L that has already zeroed the charged-back deal, you
   have charged yourself twice for one lapse.

   Derived, never stored -- the same choice policy-type.js makes. The pool is
   rebuilt from the deal list on every render, so fixing a wrong chargeback
   amount or a wrong date re-settles every payout after it instead of leaving a
   stored balance that no longer reconciles with anything.

   Personal commission and overrides share one pool per carrier, because the
   carrier nets against one agent number. Each entry still remembers which
   stream it came from, so a balance can be explained.

   Pure functions. No DOM, no store, no formatting.
   ========================================================================== */
(function (global) {
  "use strict";

  function num(v) {
    if (v === "" || v == null) return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  function normCarrier(s) {
    return String(s == null ? "" : s).trim().toLowerCase().replace(/\s+/g, " ");
  }

  /* An undated event can't be ordered against the others, and order is the
     whole calculation -- a chargeback only draws against commission that comes
     after it. Undated events sort last rather than silently landing in 1970. */
  function dateKey(e) {
    var d = String(e && e.date || "").slice(0, 10);
    return d || "9999-99-99";
  }

  /* What kind of event this is.

       charge       adds debt (a chargeback, or a balance entered by hand)
       credit       reduces debt and pays out nothing -- money settled some
                    other way: paid out of pocket, or a correction where the
                    carrier's statement and this app disagreed
       commission   reduces debt, and whatever is left over is paid

     Inferred from the sign when not given, so the deal-derived events built
     before any of this existed still mean what they always meant. */
  function cents(n) { return Math.round((Number(n) || 0) * 100) / 100; }

  function isoToday() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") +
           "-" + String(d.getDate()).padStart(2, "0");
  }

  function typeOf(e) {
    if (e && e.type) return e.type;
    return (e && e.amount < 0) ? "charge" : "commission";
  }

  /* Same-day order: charges land, then credits settle them, then commission
     draws against whatever is left. A deal written the day a clawback posts is
     written through rather than slipping past it, and a payment made that day
     is counted before the deal has to cover it. */
  function rank(e) {
    var t = typeOf(e);
    // A statement settles LAST on its day, because it is a statement of where
    // the balance stood at the end of it. Anything else on that date is part
    // of what the carrier was looking at when they wrote the figure down.
    return t === "charge" ? 0 : t === "credit" ? 1 : t === "balance" ? 3 : 2;
  }

  function sortEvents(a, b) {
    var ka = dateKey(a), kb = dateKey(b);
    if (ka !== kb) return ka < kb ? -1 : 1;
    return rank(a) - rank(b);
  }

  /* ------------------------------------------------------------------------
     build(events) -> the pool, and what each earning event paid out.

     An event is { id, date, carrier, amount, kind, label }:
       amount < 0  a chargeback -- adds that much debt with the carrier
       amount > 0  commission -- draws the balance down before paying out
       kind        "personal" or "override", for explaining a balance
       label       free text (client name, agent name) for the entry list

     Returns:
       totalDebt   everything still outstanding, across carriers
       carriers    [{ carrier, label, debt, charged, written, entries }]
                   only carriers that have ever had a chargeback
       byId        { eventId: { earned, applied, net, carrier, debtAfter } }
       applied     total written through, across carriers
     ---------------------------------------------------------------------- */
  /* ------------------------------------------------------------------------
     build(events, asOf)

     Settles the whole timeline, future included -- a scheduled payment has to
     know what it will net, or the coming-up card would promise money a balance
     is going to eat.

     But the BALANCE is a fact about today, not about 2027. Settling the future
     as though it had happened reported a debt of zero the moment the scheduled
     payments added up to the charge, however many months away they were: a
     live $876 balance read "all clear · settled in full" because payments
     running into the following July had been counted as already made.

     So each pool carries two numbers: `debt`, what is owed right now, and
     `debtLater`, what the schedule is still going to take off it. They are the
     same thing measured at two moments, and the card needs both.
     ---------------------------------------------------------------------- */
  function build(events, asOf) {
    var list = (events || []).filter(function (e) {
      if (!e || !e.carrier || num(e.amount) == null) return false;
      // Zero is meaningless for a payment or a charge, but "the statement says
      // you are clear" is the most useful statement there is.
      return num(e.amount) !== 0 || typeOf(e) === "balance";
    }).slice().sort(sortEvents);

    var today = String(asOf || "").slice(0, 10) || isoToday();

    var pools = {};          // normalised carrier -> pool
    var byId = {};
    var settled = [];        // every event with what it actually paid, in order
    var applied = 0;         // taken off by payments that have actually happened
    var appliedLater = 0;    // the schedule's share, still to come

    function pool(e) {
      var k = normCarrier(e.carrier);
      if (!pools[k]) {
        pools[k] = {
          carrier: k,
          label: String(e.carrier).trim(),   // first spelling seen wins, for display
          debt: 0, debtNow: 0, debtLater: 0, touched: false,
          charged: 0, written: 0, credited: 0, entries: []
        };
      }
      return pools[k];
    }

    /* Events are in date order, so the last value a pool holds while still
       on or before today IS its balance today. Snapshot after every such
       event rather than trying to find the boundary. */
    function mark(p, e) { if (e.date <= today) p.debtNow = p.debt; }

    list.forEach(function (e) {
      var p = pool(e);
      var amt = num(e.amount);
      var kind = typeOf(e);

      if (kind === "credit") {
        // Can only settle what is actually owed. Paying more than the balance
        // is almost always a typo or a double entry, so the excess is reported
        // rather than quietly turned into a carrier that owes you money.
        var pay = Math.abs(amt);
        var settledAmt = Math.min(p.debt, pay);
        p.debt -= settledAmt;
        p.written += settledAmt;
        p.credited += settledAmt;
        if (e.date <= today) applied += settledAmt; else appliedLater += settledAmt;
        p.entries.push({
          type: "credit", id: e.id, date: e.date, kind: e.kind || "manual",
          label: e.label || "", amount: settledAmt, over: pay - settledAmt, debtAfter: p.debt
        });
        mark(p, e);
        byId[e.id] = { earned: 0, applied: settledAmt, net: 0, over: pay - settledAmt,
                       carrier: p.label, debtAfter: p.debt };
        settled.push({ id: e.id, date: e.date, ym: String(e.date || "").slice(0, 7),
                       carrier: p.label, type: "credit", amount: settledAmt, net: 0,
                       applied: settledAmt, dealId: e.dealId, payKind: e.payKind,
                       kind: e.kind || "manual" });
        return;
      }

      /* The carrier's statement is the authority, so this does not add or
         subtract -- it SETS the balance to what the statement says, at the
         date of that statement. Stored as the target rather than as a delta,
         because the balance either side of it is derived: a delta worked out
         today would be wrong the moment a deal or a chargeback is edited,
         whereas "on this date the carrier said it was X" stays true. */
      if (kind === "balance") {
        var target = Math.abs(amt);
        var before = p.debt;
        var delta = target - before;
        p.debt = target;
        p.touched = true;
        if (delta < 0) {
          p.written += -delta;
          p.credited += -delta;
          if (e.date <= today) applied += -delta; else appliedLater += -delta;
        } else {
          p.charged += delta;
        }
        p.entries.push({
          type: "balance", id: e.id, date: e.date, kind: "statement",
          label: e.label || "", amount: target, delta: delta, debtAfter: p.debt
        });
        byId[e.id] = { earned: 0, applied: 0, net: 0, carrier: p.label,
                       target: target, delta: delta, debtAfter: p.debt };
        settled.push({ id: e.id, date: e.date, ym: String(e.date || "").slice(0, 7),
                       carrier: p.label, type: "balance", amount: target, net: 0,
                       applied: 0, delta: delta, kind: "statement" });
        mark(p, e);
        return;
      }

      if (kind === "charge" || amt < 0) {
        var debt = Math.abs(amt);
        p.charged += debt;
        p.debt += debt;
        p.entries.push({
          type: "chargeback", id: e.id, date: e.date, kind: e.kind || "personal",
          label: e.label || "", amount: debt, debtAfter: p.debt
        });
        mark(p, e);
        byId[e.id] = { earned: 0, applied: 0, net: 0, carrier: p.label, debtAfter: p.debt };
        settled.push({ id: e.id, date: e.date, ym: String(e.date || "").slice(0, 7),
                       carrier: p.label, type: "charge", amount: debt, net: 0, applied: 0,
                       dealId: e.dealId, payKind: e.payKind, kind: e.kind || "personal" });
        return;
      }

      // Commission. Whatever is owed comes off the top; the rest is paid.
      var use = Math.min(p.debt, amt);
      p.debt -= use;
      p.written += use;
      if (e.date <= today) applied += use; else appliedLater += use;
      if (use > 0) {
        p.entries.push({
          type: "written", id: e.id, date: e.date, kind: e.kind || "personal",
          label: e.label || "", amount: use, debtAfter: p.debt
        });
      }
      mark(p, e);
      byId[e.id] = {
        earned: amt, applied: use, net: amt - use,
        carrier: p.label, debtAfter: p.debt
      };
      settled.push({ id: e.id, date: e.date, ym: String(e.date || "").slice(0, 7),
                     carrier: p.label, type: "commission", amount: amt, net: amt - use,
                     applied: use, dealId: e.dealId, payKind: e.payKind,
                     kind: e.kind || "personal", label: e.label || "" });
    });

    /* `debt` is now what is owed TODAY, which is what every caller means by
       it. What the schedule will still take is `debtLater`, kept separately so
       the card can say "and this is how it clears" without pretending it
       already has. Rounded to the cent: a balance is money, and a residue of
       1e-13 should read as clear rather than as a tenth of a penny owed. */
    Object.keys(pools).forEach(function (k) {
      var p = pools[k];
      p.debtLater = cents(p.debtNow - p.debt);   // what the future pays off
      p.debt = cents(p.debtNow);
      delete p.debtNow;
    });

    var carriers = Object.keys(pools).map(function (k) { return pools[k]; })
      .filter(function (p) { return p.charged > 0 || p.credited > 0 || p.touched; })
      .sort(function (a, b) { return b.debt - a.debt || b.charged - a.charged; });

    var totalDebt = cents(carriers.reduce(function (t, p) { return t + p.debt; }, 0));

    return { totalDebt: totalDebt, applied: cents(applied),
             appliedLater: cents(appliedLater), asOf: today,
             carriers: carriers, byId: byId, settled: settled };
  }

  /* ------------------------------------------------------------------------
     What a chargeback on this deal costs.

     Defaults to the full commission advanced, which is the worst case and the
     right default: the carrier claws back the unearned months, and until the
     statement arrives you don't know how many of them there were. An explicit
     cbAmount -- including an explicit 0 -- always wins.
     ---------------------------------------------------------------------- */
  function chargebackAmount(d) {
    if (!d) return 0;
    var explicit = num(d.cbAmount);
    if (explicit != null) return Math.abs(explicit);
    return Math.abs(num(d.com) || 0);
  }

  function chargebackDate(d) {
    return String((d && (d.cbDate || d.issuedDate || d.date)) || "").slice(0, 10);
  }

  /* ------------------------------------------------------------------------
     Does this chargeback still owe anything?

     Only if it carries a chargeback date. That field came into existence with
     this module, so every chargeback marked before it is, by definition,
     undated -- and those are settled history: the carrier recovered them out
     of checks that were cashed long ago. Creating debt from them now would
     take the same money twice.

     This is why the form never fills a date in on a chargeback that already
     had none. Typing one is a deliberate act, and it is what makes a
     chargeback live.
     ---------------------------------------------------------------------- */
  function isLive(d) {
    return !!(d && d.status === "Chargeback" && String(d.cbDate || "").trim());
  }

  /* ------------------------------------------------------------------------
     fromDeals(deals) -> events for your own book.

     Issued deals earn. Charged-back deals create debt and earn nothing -- the
     advance they already paid out is spent money, not something available to
     write off a later balance, so it is not an earning event here.
     ---------------------------------------------------------------------- */
  function fromDeals(deals) {
    var out = [];
    (deals || []).forEach(function (d) {
      if (!d || !d.carrier) return;

      /* Every payment the policy produces, not one lump at issue: the advance,
         the back end months ten to twelve, and the monthly payments on a
         policy written with no advance. Each is commission in its own right,
         so each draws against a carrier balance in the order it arrives --
         which is what lets a back-end payment clear a chargeback that happened
         after the advance was paid.

         Order does the hard part. A charged-back deal's advance sits earlier in
         the stream than the clawback it caused, so it can never draw against a
         debt that did not exist yet -- but it will draw against an older
         balance with the same carrier, which is right. */
      if (global.HubSchedule) {
        HubSchedule.payments(d).forEach(function (p) {
          if (p.amount <= 0) return;
          out.push({
            id: p.id, date: p.date, carrier: d.carrier, amount: p.amount,
            kind: "personal", label: d.client || "", payKind: p.kind, dealId: d.id
          });
        });
      } else if (d.status === "Issued") {
        // No schedule module: fall back to the single lump this used to be.
        var com = num(d.com) || 0;
        if (com > 0) {
          out.push({
            id: "pa:" + (d.id || ""), date: String(d.issuedDate || d.date || "").slice(0, 10),
            carrier: d.carrier, amount: com, kind: "personal", label: d.client || "",
            payKind: "advance", dealId: d.id
          });
        }
      }

      if (d.status === "Chargeback" && isLive(d)) {
        var cb = chargebackAmount(d);
        if (cb > 0) {
          out.push({
            id: "cb:" + (d.id || ""), date: chargebackDate(d), carrier: d.carrier,
            amount: -cb, kind: "personal", label: d.client || "", dealId: d.id
          });
        }
      }
    });
    return out;
  }

  /* ------------------------------------------------------------------------
     fromAdjustments(list) -> events for what you entered by hand.

     Three kinds, stored on the adjustment itself:

       payment     you settled some of the balance out of your own pocket
       correction  the carrier's statement and this app disagreed, and the
                   statement wins
       charge      a balance this app has no way to derive -- a policy written
                   before the tracker, a carrier fee, or a statement that says
                   you owe more than the deals account for

     payment and correction both come off the balance; they are kept apart only
     so the entry list can say which it was months later. Neither pays anything
     out, and neither touches commission: a payment is money you moved yourself,
     so if you want it against your profit it goes in Expenses like any other
     cost.
     ---------------------------------------------------------------------- */
  function fromAdjustments(list) {
    var out = [];
    (list || []).forEach(function (a) {
      if (!a || !a.carrier) return;
      var amt = Math.abs(num(a.amount) || 0);
      // A statement that says the balance is zero is a real statement, so a
      // balance entry of 0 has to survive. Every other kind of nothing does not.
      if (!amt && a.kind !== "balance") return;
      out.push({
        id: "adj:" + (a.id || ""),
        date: String(a.date || "").slice(0, 10),
        carrier: a.carrier,
        amount: amt,
        type: a.kind === "balance" ? "balance"
            : a.kind === "charge" ? "charge" : "credit",
        kind: "manual",
        label: a.note || (a.kind === "payment" ? "Paid out of pocket"
             : a.kind === "charge" ? "Added by hand"
             : a.kind === "balance" ? "Statement balance" : "Correction"),
        adjKind: a.kind || "correction"
      });
    });
    return out;
  }

  /* Convenience for a page that only cares about its own book. */
  function forDeals(deals, adjustments, asOf) {
    return build(fromDeals(deals).concat(fromAdjustments(adjustments)), asOf);
  }

  /* The id build() files a deal's ADVANCE under, so a renderer can look up
     what the policy actually paid at issue. The back-end and monthly payments
     have ids of their own, from hub-schedule.js. */
  function dealEventId(d) { return "pa:" + ((d && d.id) || ""); }
  function chargebackEventId(d) { return "cb:" + ((d && d.id) || ""); }

  global.HubDebt = {
    build: build,
    fromDeals: fromDeals,
    fromAdjustments: fromAdjustments,
    forDeals: forDeals,
    chargebackAmount: chargebackAmount,
    chargebackDate: chargebackDate,
    isLive: isLive,
    dealEventId: dealEventId,
    chargebackEventId: chargebackEventId,
    normCarrier: normCarrier
  };
})(window);
