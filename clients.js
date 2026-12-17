/* ============================================================================
   clients.js -- the Clients page (book of business).

   A view over the shared store, nothing more: it reads deals and clients from
   HubStore and writes back only the clients array and the clientId links. It
   never writes a deal's figures, so it cannot damage anything the Deals page
   owns even when both are open.
   ========================================================================== */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var S = window.HubStore;
  var viewingId = null, editingId = null;
  var dealMonth = null;   // which month the policies list is showing

  function state() { return S.state; }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function money(n) {
    var v = Number(n);
    if (!isFinite(v)) return "—";
    return "$" + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtDay(d) {
    var p = String(d || "").split("-");
    return p.length === 3 ? Number(p[1]) + "/" + Number(p[2]) + "/" + p[0] : (d || "—");
  }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") +
           "-" + String(d.getDate()).padStart(2, "0");
  }
  function thisMonth() { return todayStr().slice(0, 7); }
  function monthLabel(ym) {
    var p = String(ym || "").split("-");
    if (p.length !== 2) return "";
    return new Date(Number(p[0]), Number(p[1]) - 1, 1)
      .toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }
  function shiftMonth(ym, by) {
    var p = ym.split("-"), d = new Date(Number(p[0]), Number(p[1]) - 1 + by, 1);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  }

  function sum(arr, f) {
    return arr.reduce(function (t, x) { var v = Number(f(x)); return t + (isFinite(v) ? v : 0); }, 0);
  }

  /* Worked out from carrier and product each time, never stored, so correcting
     the rules fixes every policy already on the board. */
  /* Paid is a yes/no, so it reads better as a mark than as another word in a
     row already carrying a status. */
  function paidTick(d) {
    return d && d.paid ? ' <span class="paid-tick" title="Paid">\u2713</span>' : "";
  }

  /* Paid and requirements are yes/no facts that change on their own, days
     after everything else about the deal is settled. Opening a form, finding
     two checkboxes and saving is a lot of ceremony for a fact you learn from
     a text message, so they are toggles on the row instead.

     Pressed state is carried on aria-pressed rather than a class, so it says
     what it means to a screen reader and styles off the same attribute. */
  function flagButtons(d) {
    if (!d || !d.id) return "";
    function one(flag, label, title) {
      var on = !!d[flag];
      /* Deliberately NOT .btn: .btn.small is more specific than .flag-btn and
         would win on padding and font size. One class, one set of rules. */
      return '<button type="button" class="flag-btn" ' +
        'data-flag="' + flag + '" data-flag-deal="' + esc(d.id) + '" ' +
        'aria-pressed="' + (on ? "true" : "false") + '" ' +
        'title="' + esc(title) + '">' + label + "</button>";
    }
    return one("paid", "Paid", "Mark whether this deal has paid out") +
           one("reqs", "Reqs", "Mark whether requirements are outstanding");
  }

  function typeCell(d) {
    var t = window.PolicyType ? PolicyType.forDeal(d) : null;
    return t ? esc(t) : '<span class="muted-cell">\u2014</span>';
  }

  function clientById(id) {
    return state().clients.find(function (c) { return c.id === id; }) || null;
  }
  function clientByName(name) {
    var key = S.normName(name);
    if (!key) return null;
    return state().clients.find(function (c) { return S.normName(c.name) === key; }) || null;
  }
  function dealsForClient(id) {
    return state().deals
      .filter(function (d) { return d.clientId === id; })
      .sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); });
  }
  function ageFrom(dob) {
    var d = new Date(String(dob) + "T12:00:00");
    if (isNaN(d.getTime())) return null;
    var now = new Date(), age = now.getFullYear() - d.getFullYear();
    var m = now.getMonth() - d.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
    return age >= 0 && age < 130 ? age + " yrs" : null;
  }

  /* ---------- the list ---------- */

  function rowFor(c) {
    var ds = dealsForClient(c.id);
    var carriers = [];
    ds.forEach(function (d) {
      var x = (d.carrier || "").trim();
      if (x && carriers.indexOf(x) === -1) carriers.push(x);
    });
    return { client: c, deals: ds, ap: sum(ds, function (d) { return d.ap; }),
             carriers: carriers, last: ds.length ? ds[0].date : "" };
  }

  /* One box over everything someone might remember about a client -- their
     name, the number they called from, or just the carrier. Every word has to
     match, so a second word narrows instead of widening. */
  /* Matched per ROW, not per client, because a row is now one policy. Searching
     a client's name matches every row they own; searching a carrier matches
     only the policies with it, instead of dragging along everything else that
     client ever bought. */
  function rowMatches(c, d, q) {
    if (!q) return true;
    // Deliberately not searched: ssn, bank. A search box is the easiest way to
    // confirm a number you already half-know, and typing one here would put it
    // in the browser's input history.
    var hay = [c.name, c.phone, c.email, c.address, c.notes]
      .concat((c.beneficiaries || []).map(function (b) { return b.name || ""; }))
      .concat(d ? [d.carrier, d.policy, d.policyNumber, d.status, d.lead, d.notes,
                   (window.PolicyType && PolicyType.forDeal(d)) || ""] : [])
      .join(" ").toLowerCase();
    return q.toLowerCase().split(/\s+/).filter(Boolean).every(function (w) {
      return hay.indexOf(w) !== -1;
    });
  }

  function renderBook() {
    var q = ($("bookSearch").value || "").trim();
    /* One row per policy, matching the month list above — the two tables read
       the same way, one filtered to a month and this one covering everything.
       A client with nothing written yet still gets a row: they are in the book,
       and a record you cannot see is a record you cannot add a policy to. */
    var rows = [];
    state().clients.map(rowFor).forEach(function (r) {
      if (!r.deals.length) {
        if (rowMatches(r.client, null, q)) rows.push({ client: r.client, deal: null });
        return;
      }
      r.deals.forEach(function (d) {
        if (rowMatches(r.client, d, q)) rows.push({ client: r.client, deal: d });
      });
    });
    var matchedIds = {};
    rows.forEach(function (r) { matchedIds[r.client.id] = 1; });
    rows.sort(function (x, y) {
      var dx = (x.deal && x.deal.date) || "", dy = (y.deal && y.deal.date) || "";
      return String(dy).localeCompare(String(dx)) ||
             x.client.name.localeCompare(y.client.name);
    });

    var total = state().clients.length;
    $("bookCount").textContent = total
      ? (q ? rows.length + (rows.length === 1 ? " match" : " matches") : total + (total === 1 ? " client" : " clients"))
      : "";

    $("bookBody").innerHTML = rows.map(function (r) {
      var d = r.deal;
      return '<tr data-client="' + esc(r.client.id) + '">' +
        "<td>" + (d && d.date ? fmtDay(d.date) : "—") + "</td>" +
        "<td><b>" + esc(r.client.name) + "</b></td>" +
        "<td>" + (d ? esc([d.carrier, d.policy].filter(Boolean).join(" · ") || "—") : "—") + "</td>" +
        "<td>" + (d ? typeCell(d) : "—") + "</td>" +
        '<td class="num">' + (d ? money(d.ap) : "—") + "</td>" +
        '<td class="num">' + (d ? money(d.com) : "—") + "</td>" +
        "<td>" + (d ? esc(d.status || "—") + paidTick(d) : '<span class="muted-cell">No policy yet</span>') + "</td>" +
        '<td class="row-actions">' + flagButtons(d) +
          '<button type="button" class="btn secondary small" data-edit-client="' + esc(r.client.id) + '"' +
          ' data-edit-row-deal="' + esc(d ? d.id : "") + '">Edit</button></td>' +
      "</tr>";
    }).join("");

    var empty = $("bookEmpty");
    empty.style.display = rows.length ? "none" : "";
    empty.textContent = total
      ? "No client matches \u201c" + q + "\u201d."
      : "No deals yet. Use Add deal — it takes the client and their policy together.";

    if (viewingId && !matchedIds[viewingId]) viewingId = null;
    renderMonthDeals();
    renderDetail();
  }

  /* ---------- policies, by month ---------- */

  /* The debt pool, rebuilt from the whole book. Cheap enough to do per render
     and far safer than caching it: the balance depends on the order of every
     deal, so a stale copy is a wrong payout figure. */
  function debtView() {
    if (!window.HubDebt) return null;
    try { return HubDebt.forDeals(state().deals, state().debtAdj, todayStr()); } catch (e) { return null; }
  }

  /* What the policy is worth over its first year, and how that gets to you.

     The column used to show the advance, which quietly understated an advanced
     deal by its back end and showed nothing at all for one written paid as
     earned. First-year commission is the same figure either way, so the two
     shapes can finally be compared -- the sub-line says how it arrives. */
  function payNote(d, view) {
    if (!window.HubSchedule) return "";
    var bits = [];
    var m = HubSchedule.monthly(d);
    if (HubSchedule.isEarned(d)) {
      if (m > 0) bits.push(money(m) + "/mo as earned");
    } else {
      if (d.com != null) bits.push(money(d.com) + " advance");
      if (m > 0) bits.push(money(m) + "/mo months 10–12");
    }
    if (view) {
      var e = view.byId[HubDebt.dealEventId(d)];
      if (e && e.applied > 0.005) bits.push(money(e.applied) + " to debt");
    }
    return bits.join(" · ");
  }

  function comCell(d, view) {
    if (!window.HubSchedule) return money(d.com);
    var total = HubSchedule.firstYear(d);
    var note = payNote(d, view);
    return money(total) + (note ? '<span class="com-net">' + esc(note) + "</span>" : "");
  }

  function renderMonthDeals() {
    var ds = state().deals
      .filter(function (d) { return String(d.date || "").slice(0, 7) === dealMonth; })
      .sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); });

    $("dealMonthLabel").textContent = monthLabel(dealMonth);

    var ap = sum(ds, function (d) { return d.ap; });
    var view = debtView();
    // The total is what these policies actually paid: gross, less anything a
    // carrier balance took. Otherwise it disagrees with the P&L commission tile.
    // First-year commission for the policies written this month -- what the
    // month's work is worth, not what lands in it. When each payment actually
    // arrives is the P&L page's question, and it answers it per month there.
    var com = sum(ds, function (d) {
      return window.HubSchedule ? HubSchedule.firstYear(d) : d.com;
    });
    $("monthDealBody").innerHTML = ds.map(function (d) {
      return '<tr data-open-deal="' + esc(d.id) + '">' +
        "<td>" + fmtDay(d.date) + "</td>" +
        "<td><b>" + esc(d.client || "—") + "</b></td>" +
        "<td>" + esc([d.carrier, d.policy].filter(Boolean).join(" · ") || "—") + "</td>" +
        "<td>" + typeCell(d) + "</td>" +
        "<td>" + esc(d.policyNumber || "—") + "</td>" +
        '<td class="num">' + money(d.ap) + "</td>" +
        '<td class="num">' + comCell(d, view) + "</td>" +
        "<td>" + esc(d.status || "—") + paidTick(d) + "</td>" +
        '<td class="row-actions">' + flagButtons(d) +
          '<button type="button" class="btn secondary small" data-edit-deal="' + esc(d.id) + '">Edit</button></td>' +
      "</tr>";
    }).join("");

    $("monthDealFoot").innerHTML = ds.length
      ? '<tr><td colspan="5">Total</td><td class="num">' + money(ap) + "</td>" +
        '<td class="num">' + money(com) + "</td><td></td><td></td></tr>"
      : "";

    var empty = $("monthDealEmpty");
    empty.style.display = ds.length ? "none" : "";
    empty.textContent = "No policies written in " + monthLabel(dealMonth) + ".";
    $("monthDealCount").textContent = ds.length
      ? "(" + ds.length + " · " + money(ap) + " AP)" : "";
  }

  /* ---------- one client, full screen ---------- */

  /* Masked until asked for, and the reveal lapses on its own. A record left
     open on a desk should not keep an SSN on screen. */
  var REVEAL_MS = 30000;
  var revealed = {};          // field -> timeout id
  var revealTimers = {};

  function maskTail(v, keep, groups) {
    var raw = String(v == null ? "" : v).replace(/\s+/g, "");
    if (!raw) return "";
    var digits = raw.replace(/\D/g, "");
    var tail = digits.slice(-keep);
    if (digits.length <= keep) return tail;
    return (groups || "") + tail;
  }
  function maskSsn(v) {
    var t = maskTail(v, 4);
    return t ? "•••-••-" + t : "";
  }
  function maskAcct(v) {
    var t = maskTail(v, 4);
    return t ? "••••" + t : "";
  }

  function secret(field, value, masker) {
    if (!value) return "—";
    var open = !!revealed[field];
    return '<span class="secret"><code>' +
      esc(open ? value : masker(value)) + "</code>" +
      '<button type="button" class="reveal" data-reveal="' + esc(field) + '">' +
      (open ? "Hide" : "Show") + "</button></span>";
  }

  function toggleReveal(field) {
    if (revealed[field]) {
      delete revealed[field];
      clearTimeout(revealTimers[field]);
    } else {
      revealed[field] = true;
      clearTimeout(revealTimers[field]);
      revealTimers[field] = setTimeout(function () {
        delete revealed[field];
        renderDetail();
      }, REVEAL_MS);
    }
    renderDetail();
  }
  function clearReveals() {
    Object.keys(revealTimers).forEach(function (k) { clearTimeout(revealTimers[k]); });
    revealed = {}; revealTimers = {};
  }

  function row(label, val) {
    return val ? "<dt>" + label + "</dt><dd>" + esc(val) + "</dd>" : "";
  }
  function rawRow(label, html) {
    return html ? "<dt>" + label + "</dt><dd>" + html + "</dd>" : "";
  }
  /* Always on the record, even when blank. Hiding an empty one meant a profile
     simply had no Medical notes heading at all, which reads as "this record
     cannot hold that" rather than "nothing written yet". */
  function noteCard(title, body) {
    var text = String(body || "").trim();
    return '<div class="card"><h2>' + title + '</h2>' +
           (text
             ? '<div class="note-body">' + esc(text) + "</div>"
             : '<div class="empty">Nothing written yet. Use Edit client to add it.</div>') +
           "</div>";
  }

  /* Everything the policy form stores, on the record itself. The old table
     showed six of these fields and the rest -- face, monthly, commission, lead,
     issued date, the policy's own notes -- could only be seen by reopening the
     edit sheet. */
  function policyBlock(d, view) {
    var sched = window.HubSchedule;
    var com = sched
      ? row("First-year commission", money(sched.firstYear(d)))
      : row("Commission", d.com == null ? "" : money(d.com));

    // How it gets to you, which is now a real choice rather than an assumption.
    var payRows = "";
    if (sched) {
      var m = sched.monthly(d);
      if (sched.isEarned(d)) {
        payRows = row("Paid", "As earned — no advance") +
                  row("Monthly", m > 0 ? money(m) + " × 12 months" : "");
      } else {
        payRows = row("Advance", d.com == null ? "" : money(d.com) + " (9 months)") +
                  row("Back end", m > 0 ? money(m) + "/mo for months 10–12" : "") +
                  (d.comBalance ? row("Held back by the cap",
                      money(d.comBalance) + ", paid as the client pays") : "");
      }
    }

    // What the carrier actually released on this one, when a balance was owed.
    var paid = "";
    if (view) {
      var e = view.byId[HubDebt.dealEventId(d)];
      if (e && e.applied > 0.005) {
        paid = row("Paid out", money(e.net) + "  (" + money(e.applied) +
                   " held back against " + (d.carrier || "the carrier") + " debt)");
      }
    }

    // A chargeback is the debt's origin, so the record has to show it or the
    // balance on the P&L page has nothing explaining it.
    var cb = "";
    if (d.status === "Chargeback" && window.HubDebt) {
      var amt = HubDebt.chargebackAmount(d);
      cb = HubDebt.isLive(d)
        ? row("Charged back", fmtDay(d.cbDate) + " · " + money(amt) +
              " of debt with " + (d.carrier || "the carrier"))
        : row("Charged back", "settled — no debt tracked");
    }

    var kv =
      row("Policy no.", d.policyNumber) +
      row("Annual premium", d.ap == null ? "" : money(d.ap)) +
      row("Target premium", d.target == null ? "" : money(d.target)) +
      row("Face amount", d.face == null ? "" : money(d.face)) +
      row("Monthly", d.monthly == null ? "" : money(d.monthly)) +
      com +
      payRows +
      paid +
      cb +
      row("Lead type", d.lead) +
      row("Issued", d.issuedDate ? fmtDay(d.issuedDate) : "") +
      (d.reqs ? "<dt>Requirements</dt><dd>Outstanding</dd>" : "");

    return '<div class="policy-block">' +
      '<div class="pb-head">' +
        "<div><b>" + esc([d.carrier, d.policy].filter(Boolean).join(" · ") || "Policy") + "</b>" +
        '<div class="pb-sub">' + fmtDay(d.date) + " · " + typeCell(d) + " · " +
          esc(d.status || "—") + paidTick(d) + "</div></div>" +
        '<div class="spacer"></div>' +
        '<div class="row-actions">' + flagButtons(d) +
        '<button type="button" class="btn secondary small" data-edit-deal="' + esc(d.id) + '">Edit</button></div>' +
      "</div>" +
      (kv ? '<dl class="kv">' + kv + "</dl>" : "") +
      (String(d.notes || "").trim()
        ? '<div class="pb-notes"><span>Notes</span><div class="note-body">' + esc(d.notes) + "</div></div>"
        : "") +
      "</div>";
  }

  function renderDetail() {
    var box = $("clientDetail");
    var c = viewingId ? clientById(viewingId) : null;
    if (!c) {
      box.hidden = true; box.innerHTML = "";
      document.body.style.overflow = "";
      return;
    }
    box.hidden = false;
    document.body.style.overflow = "hidden";   // the screen scrolls, not the page

    var ds = dealsForClient(c.id);
    var bens = (c.beneficiaries || []).filter(function (b) { return (b.name || "").trim(); });
    var bank = c.bank || {};
    var age = c.dob ? ageFrom(c.dob) : null;

    var policies = ds.length
      ? (function (v) {
          return ds.map(function (d) { return policyBlock(d, v); }).join("");
        })(debtView())
      : '<div class="empty">No policies yet. Use Add policy to log one.</div>';

    var beneficiaries = bens.length
      ? '<div class="table-scroll"><table><thead><tr><th>Name</th><th>Relationship</th>' +
        '<th>Date of birth</th><th class="num">Share</th><th>Type</th></tr></thead><tbody>' +
        bens.map(function (b) {
          return "<tr><td>" + esc(b.name) + "</td><td>" + esc(b.rel || "—") + "</td>" +
            "<td>" + (b.dob ? fmtDay(b.dob) : "—") + "</td>" +
            '<td class="num">' + (b.pct == null || b.pct === "" ? "—" : b.pct + "%") + "</td>" +
            "<td>" + esc(b.type || "Primary") + "</td></tr>";
        }).join("") + "</tbody></table></div>"
      : '<div class="empty">No beneficiaries recorded.</div>';

    var hasSensitive = c.ssn || bank.name || bank.routing || bank.account;

    box.innerHTML =
      '<div class="cs-bar">' +
        '<button type="button" class="cs-back" id="clientClose">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>' +
          "<span>Clients</span></button>" +
        "<div><h2>" + esc(c.name) + "</h2>" +
        '<div class="cs-sub">' +
          (c.dob ? fmtDay(c.dob) + (age ? " · " + age : "") : "No date of birth on file") +
        "</div></div>" +
        '<div class="spacer"></div>' +
        '<button type="button" class="btn" id="csAddDeal">Add policy</button>' +
        '<button type="button" class="btn secondary" data-edit-client="' + esc(c.id) + '">Edit client</button>' +
      "</div>" +

      '<div class="cs-body">' +
        '<div class="cs-col">' +
          '<div class="card"><div class="cs-stat">' +
            '<div><div class="s-label">Policies</div><div class="s-value">' + ds.length + "</div></div>" +
            '<div><div class="s-label">Total AP</div><div class="s-value">' + money(sum(ds, function (d) { return d.ap; })) + "</div></div>" +
            '<div><div class="s-label">Last deal</div><div class="s-value">' + (ds.length ? fmtDay(ds[0].date) : "—") + "</div></div>" +
          "</div></div>" +
          '<div class="card"><h2>Policies</h2>' + policies + "</div>" +
          '<div class="card"><h2>Beneficiaries</h2>' + beneficiaries + "</div>" +
          noteCard("General notes", c.notes) +
          noteCard("Medical notes", c.medicalNotes) +
          noteCard("Financial notes", c.financialNotes) +
        "</div>" +

        '<div class="cs-col">' +
          '<div class="card"><h2>Contact</h2><dl class="kv">' +
            row("Phone", c.phone) + row("Email", c.email) + row("Address", c.address) +
            (c.phone || c.email || c.address ? "" : "<dt>—</dt><dd>Nothing on file</dd>") +
          "</dl></div>" +
          '<div class="card"><h2>Sensitive details</h2>' +
            (hasSensitive
              ? '<dl class="kv">' +
                  rawRow("SSN", c.ssn ? secret("ssn", c.ssn, maskSsn) : "") +
                  row("Bank", bank.name) +
                  rawRow("Routing", bank.routing ? secret("routing", bank.routing, maskAcct) : "") +
                  rawRow("Account", bank.account ? secret("account", bank.account, maskAcct) : "") +
                "</dl>"
              : '<div class="empty">Nothing on file.</div>') +
          "</div>" +
        "</div>" +
      "</div>";
  }

  /* Opening a record pushes a history entry, so the phone's back gesture and
     the browser's back button mean "back to the list" rather than "leave the
     Clients page". Without it, a full-screen record is a trap on mobile: it
     looks like a page you navigated to, so back is the obvious way out, and it
     would have thrown you off the hub entirely. */
  var pushedState = false;

  function openRecord(id) {
    clearReveals();
    viewingId = id;
    renderDetail();
    $("clientDetail").scrollTop = 0;
    if (!pushedState) {
      try { history.pushState({ clientRecord: true }, ""); pushedState = true; } catch (e) {}
    }
  }

  /* Closing by hand walks history back, so the entry is consumed rather than
     left behind -- otherwise the next back press would silently reopen it. */
  function closeRecord() {
    if (pushedState) { history.back(); return; }   // popstate finishes the job
    dropRecord();
  }

  function dropRecord() {
    clearReveals();
    viewingId = null;
    renderDetail();
  }

  window.addEventListener("popstate", function () {
    pushedState = false;
    if (!$("clientDetail").hidden) dropRecord();
  });

  /* ---------- the sheet ---------- */

  /* "client"  -- editing someone who already exists, no policy involved
     "deal"    -- the main path: a new client and their first policy at once
     "policy"  -- another policy for a client who already exists */
  var sheetMode = "client";

  function openSheet(focusId) {
    $("clientScrim").classList.add("show");
    $("clientSheet").classList.add("show");
    setTimeout(function () { var n = $(focusId); if (n) n.focus(); }, 180);
  }
  function closeSheet() {
    $("clientSheet").classList.remove("show");
    $("clientScrim").classList.remove("show");
    editingId = null;
    dealEditingId = null;
  }

  function applyMode(mode) {
    sheetMode = mode;
    $("clientSections").hidden = mode === "policy";
    $("policySection").hidden = mode === "client";
    $("c-name").required = mode !== "policy";
    $("x-date").required = mode !== "client";
    // Whichever halves are on screen can be deleted from here.
    $("clientDelete").style.display =
      (editingId && (mode === "client" || mode === "both")) ? "" : "none";
    $("dealDelete").style.display =
      (dealEditingId && (mode === "policy" || mode === "both")) ? "" : "none";
  }

  function benRow(b) {
    b = b || {};
    var row = document.createElement("div");
    row.className = "ben-row";
    row.innerHTML =
      '<div class="field"><label>Name</label><input type="text" class="wide b-name"></div>' +
      '<div class="field"><label>Relationship</label><input type="text" class="wide b-rel"></div>' +
      '<div class="field"><label>Date of birth</label><input type="date" class="b-dob"></div>' +
      '<div class="field"><label>Share %</label><input type="number" class="pct b-pct" min="0" max="100" step="1"></div>' +
      '<div class="field"><label>Type</label><select class="b-type"><option>Primary</option><option>Contingent</option></select></div>' +
      '<button type="button" class="x" aria-label="Remove beneficiary">&times;</button>';
    row.querySelector(".b-name").value = b.name || "";
    row.querySelector(".b-rel").value = b.rel || "";
    row.querySelector(".b-dob").value = b.dob || "";
    row.querySelector(".b-pct").value = b.pct == null ? "" : b.pct;
    row.querySelector(".b-type").value = b.type || "Primary";
    row.querySelector(".x").addEventListener("click", function () { row.remove(); benMeta(); });
    row.addEventListener("input", benMeta);
    row.addEventListener("change", benMeta);
    return row;
  }

  /* Shares are shown, never enforced: contingents legitimately add to another
     100, and a half-filled form shouldn't block saving. */
  function benMeta() {
    var rows = Array.prototype.slice.call($("benRows").children);
    $("benEmpty").style.display = rows.length ? "none" : "";
    var tally = { Primary: 0, Contingent: 0 }, seen = {};
    rows.forEach(function (r) {
      var t = r.querySelector(".b-type").value || "Primary";
      var v = parseFloat(r.querySelector(".b-pct").value);
      seen[t] = true;
      if (!isNaN(v)) tally[t] += v;
    });
    var parts = ["Primary", "Contingent"].filter(function (t) { return seen[t]; })
      .map(function (t) { return t.toLowerCase() + " " + tally[t] + "%"; });
    var el = $("benTotal");
    el.textContent = parts.length ? "Shares: " + parts.join(" · ") : "";
    el.classList.toggle("over", tally.Primary > 100 || tally.Contingent > 100);
  }

  function fillForm(c) {
    $("c-name").value = c ? c.name || "" : "";
    $("c-dob").value = c ? c.dob || "" : "";
    $("c-phone").value = c ? c.phone || "" : "";
    $("c-email").value = c ? c.email || "" : "";
    $("c-address").value = c ? c.address || "" : "";
    $("c-notes").value = c ? c.notes || "" : "";
    $("c-medical").value = c ? c.medicalNotes || "" : "";
    $("c-financial").value = c ? c.financialNotes || "" : "";
    var bank = (c && c.bank) || {};
    $("c-ssn").value = c ? c.ssn || "" : "";
    $("c-bank-name").value = bank.name || "";
    $("c-bank-routing").value = bank.routing || "";
    $("c-bank-account").value = bank.account || "";
    $("benRows").innerHTML = "";
    ((c && c.beneficiaries) || []).forEach(function (b) { $("benRows").appendChild(benRow(b)); });
    benMeta();
  }

  /* dealId turns this into an edit of the client AND that policy in one sheet.
     A row in the book is a client and one of their policies, so its Edit
     button opens both rather than making you fix the phone number here and
     the premium somewhere else. Without a dealId it is the client alone. */
  function editClient(id, dealId) {
    var c = id ? clientById(id) : null;
    editingId = c ? c.id : null;
    var d = dealId ? state().deals.find(function (x) { return x.id === dealId; }) : null;

    fillForm(c);
    if (dealId !== undefined && c) {
      fillDealForm(d, c.id);
      $("dealForClient").innerHTML = "";
      $("clientFormTitle").textContent = d ? "Edit client & policy" : "Edit client · add a policy";
      $("clientSubmit").textContent = "Save";
      $("policySectionTitle").textContent = d ? "Policy" : "Add a policy";
      applyMode("both");
    } else {
      dealEditingId = null;
      $("dealForClient").innerHTML = "";
      $("clientFormTitle").textContent = "Edit client";
      $("clientSubmit").textContent = "Save client";
      applyMode("client");
    }
    openSheet("c-name");
  }

  /* The main path. One sheet, one submit: the client and the policy they just
     bought go in together, because that is one event. */
  function addDeal() {
    editingId = null;
    dealEditingId = null;
    dealClientId = null;
    fillForm(null);
    fillDealForm(null, null);
    $("dealForClient").innerHTML = "";
    $("clientFormTitle").textContent = "Add a deal";
    $("clientSubmit").textContent = "Add deal";
    $("policySectionTitle").textContent = "Policy";
    applyMode("deal");
    openSheet("c-name");
  }

  function readBeneficiaries() {
    return Array.prototype.slice.call($("benRows").children).map(function (r) {
      var pct = r.querySelector(".b-pct").value;
      return {
        name: r.querySelector(".b-name").value.trim(),
        rel: r.querySelector(".b-rel").value.trim(),
        dob: r.querySelector(".b-dob").value,
        pct: pct === "" ? null : Number(pct),
        type: r.querySelector(".b-type").value
      };
    }).filter(function (b) { return b.name || b.rel || b.dob || b.pct != null; });
  }

  /* ---------- the deal sheet ----------
     Adding a policy happens here now, against a client you already have open,
     so a deal can no longer be logged with a name that matches nobody. Pricing
     comes from comp-calc.js, the same module the Deals page uses. */

  var dealEditingId = null;
  var dealClientId = null;
  var comAutoFilled = false;
  var typeAutoFilled = false;
  var pendingFull = null;

  function num(v) {
    if (v === "" || v == null) return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }
  function contractLevel() {
    try { return window.HubContract ? HubContract.get() : null; } catch (e) { return null; }
  }

  function fillList(id, primary, fallback) {
    var el = $(id);
    if (!el) return;
    var seen = {}, out = [];
    (primary && primary.length ? primary : (fallback || [])).forEach(function (v) {
      var t = String(v == null ? "" : v).trim();
      if (!t || seen[t.toLowerCase()]) return;
      seen[t.toLowerCase()] = 1; out.push(t);
    });
    el.innerHTML = out.map(function (v) { return '<option value="' + esc(v) + '">'; }).join("");
  }

  function refreshDealLists() {
    fillList("xCarrierList", Object.keys(window.COMP_CARRIERS || {}), []);
    var ckey = window.CompCalc && CompCalc.findCarrierKey($("x-carrier").value);
    if (ckey) fillList("xProductList", Object.keys(COMP_CARRIERS[ckey].products), []);
    else fillList("xProductList", state().deals.map(function (d) { return d.policy; }), ["WL", "Term", "IUL", "FE"]);
    fillList("xLeadList", state().deals.map(function (d) { return d.lead; }), []);
  }

  /* The product usually says what type it is, so the box fills itself as you
     type the carrier and product. Touch it once and it stops guessing — which
     is how the five American Amicable products nothing can classify get a type
     at all. */
  function syncPolicyType() {
    var el = $("x-type");
    if (!el || typeAutoFilled === "locked") return;
    var guess = window.PolicyType
      ? PolicyType.of($("x-carrier").value, $("x-policy").value) : null;
    if (guess && el.value !== guess) { el.value = guess; typeAutoFilled = true; }
  }

  function syncTargetField() {
    var f = $("xTargetField");
    if (!f) return;
    var show = window.CompCalc && CompCalc.looksLikeIul($("x-policy").value);
    f.hidden = !show;
    if (!show) $("x-target").value = "";
  }

  /* The chargeback fields only make sense on a charged-back policy, and the
     note has to say what the debt does -- a number in a box called "amount
     charged back" doesn't tell you the carrier is about to withhold it from
     your next deal. */
  var apAutoFilled = false;
  var cbWasUndated = false;   // arrived as a chargeback with no date: settled history
  var monthlyAutoFilled = false;

  function syncChargebackFields() {
    var on = $("x-status").value === "Chargeback";
    var df = $("xCbDateField"), af = $("xCbAmountField");
    if (!df || !af) return;
    df.hidden = !on;
    af.hidden = !on;
    if (!on) { $("x-cb-date").value = ""; $("x-cb-amount").value = ""; }
    else if (!$("x-cb-date").value && !cbWasUndated) {
      // Auto-fill only when this is becoming a chargeback now. A chargeback
      // that was already on the record with no date is settled history --
      // filling a date in for it would quietly create a debt that the carrier
      // collected months ago, just because the record was opened.
      //
      // TODAY, never the issue date. This date is when the debt starts, not
      // when the policy was written. Defaulting it back to issue put the
      // charge months in the past, where it ate commissions that had already
      // been paid -- which cleared the debt to zero and revised those months
      // down, the one thing a chargeback must never do.
      $("x-cb-date").value = todayStr();
    }
    syncChargebackNote();
  }

  /* Every carrier name already in the book, normalised the same way the debt
     pool normalises them -- so the check here and the pooling there agree. */
  function bookHasCarrier(name) {
    if (!window.HubDebt || !name) return true;   // can't check, don't cry wolf
    var want = HubDebt.normCarrier(name);
    var deals = (state() && state().deals) || [];
    var editing = (typeof dealEditingId !== "undefined" && dealEditingId) ? dealEditingId : "";
    for (var i = 0; i < deals.length; i++) {
      var d = deals[i];
      if (!d || !d.carrier) continue;
      if (editing && d.id === editing) continue;        // not itself
      if (HubDebt.normCarrier(d.carrier) === want) return true;
    }
    return false;
  }

  function syncChargebackNote() {
    var el = $("xCbNote");
    if (!el || $("x-status").value !== "Chargeback") { if (el) el.textContent = ""; return; }
    // No date means no debt -- say so, rather than leaving him to infer it from
    // a figure that never appears on the debt card.
    if (!$("x-cb-date").value) {
      el.textContent = "no date — treated as settled, adds no debt. Put a date in to start tracking it.";
      el.className = "com-note";
      return;
    }
    var typed = num($("x-cb-amount").value);
    var com = num($("x-com").value) || 0;
    var amt = typed != null ? Math.abs(typed) : com;
    var carrier = $("x-carrier").value.trim();
    /* A paid-as-earned policy has no advance, so there is normally nothing
       unearned for the carrier to take back -- it just stops paying. That is
       the whole point of as-earned, but "no debt" with no reason given reads
       like the app missed the chargeback, so say which it is. */
    if (!amt && isEarnedPay()) {
      el.textContent = "no debt — paid as earned, so there was no advance to take back. " +
        "The monthly payments just stop. If the carrier is clawing a month back, type the amount.";
      el.className = "com-note";
      return;
    }
    if (!amt) { el.textContent = "no debt — nothing to write off"; el.className = "com-note"; return; }

    /* Debt is pooled per carrier by name. So a chargeback typed "MOO" never
       pays itself off out of deals typed "Mutual of Omaha" -- it sits in a
       pool of its own forever while the real carrier pays out in full. The
       names in the book are the source of truth, so check against them. */
    var mismatch = carrier && !bookHasCarrier(carrier);
    if (mismatch) {
      el.textContent = "adds " + money(amt) + " of debt under \u201c" + carrier + "\u201d — " +
        "no other deal uses that carrier name, so this debt will never be paid off by " +
        "your other policies. Check the spelling matches the rest of your book.";
      el.className = "com-note";
      return;
    }

    // A date in the past is a real thing to want -- a chargeback you are only
    // entering now but that the carrier took weeks ago -- so it is allowed.
    // But it reaches back: every commission from this carrier since then gets
    // eaten, and those months drop. Say so plainly rather than letting the
    // debt quietly come out at zero.
    var when = $("x-cb-date").value;
    if (when < todayStr()) {
      el.textContent = "adds " + money(amt) + " of debt" + (carrier ? " with " + carrier : "") +
        " dated " + when + " — back-dated, so every " + (carrier || "carrier") +
        " payment since then comes off it. Use the date the debt first showed on a" +
        " statement; a policy often lapses weeks before the carrier posts it.";
      el.className = "com-note";
      return;
    }
    el.textContent = "adds " + money(amt) + " of debt" + (carrier ? " with " + carrier : "") +
      " · comes off your next " + (carrier || "carrier") + " commission";
    el.className = "com-note";
  }

  /* Advanced or paid as earned. Same first-year commission either way -- the
     advance is nine months of it paid at once, as-earned is twelve monthly
     payments -- so the switch moves money between months rather than changing
     how much there is. */
  /* Which day of the month the carrier pays. Blank means the issue day, which
     is what the schedule assumed before this field existed -- so leaving it
     empty changes nothing for any deal already on the board. */
  function payDayValue() {
    var v = num($("x-payday").value);
    if (v == null) return null;
    v = Math.round(v);
    return (v >= 1 && v <= 31) ? v : null;
  }

  function ordinal(n) {
    var s = ["th", "st", "nd", "rd"], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function syncPayDayNote() {
    var el = $("xPayDayNote");
    if (!el) return;
    var v = payDayValue();
    if (v == null) {
      var issue = ($("x-issued-date").value || $("x-date").value || "").slice(0, 10).split("-")[2];
      el.textContent = issue
        ? "blank = the " + ordinal(parseInt(issue, 10)) + ", from the issue date"
        : "blank = the issue date's day";
      return;
    }
    el.textContent = "monthly commission and back ends land on the " + ordinal(v) +
      (v > 28 ? " — short months use the last day" : "");
  }

  /* AP is the annual premium, so it is twelve times the monthly -- there is no
     reason to make anyone type both. It stops auto-filling the moment you type
     an AP yourself, because some carriers bill annually at a discount and the
     typed figure is then the real one. */
  function syncApFromMonthly() {
    var mEl = $("x-monthly"), apEl = $("x-ap"), note = $("xApNote");
    if (!mEl || !apEl) return;
    var m = num(mEl.value);
    if (m != null && m > 0 && (apEl.value === "" || apAutoFilled)) {
      apEl.value = (m * 12).toFixed(2);
      apAutoFilled = true;
    }
    if (note) {
      note.textContent = apAutoFilled && num(apEl.value) != null
        ? "auto · 12 × " + money(m || 0) : "";
    }
    recalcCommission();     // AP feeds the comp guide, so commission follows
  }

  function isEarnedPay() { return $("x-payas").value === "earned"; }

  /* ------------------------------------------------------------------------
     What a policy must have before it is worth saving.

     Two of these are conditional, and deliberately so:

     Issued date is required only once the status says the policy issued. Most
     of the board is Submitted, Approved or Pending -- policies that have not
     issued and cannot have an issue date. Demanding one on every save would
     make it impossible to log a deal the day you write it, which is when you
     actually log it.

     Pays on the is required only for paid as earned, because that is the only
     shape where it decides when money arrives from the start. On an advanced
     deal it only times the back end in months ten to twelve, so a blank one
     falls back to the issue day and nothing breaks.
     ---------------------------------------------------------------------- */
  /* A status the dropdown no longer offers (Approved, Active and Pending were
     retired 2026-12-03) must still round-trip. Without an option of its own the
     select falls back to the first one, and saving would quietly restatus a
     deal nobody meant to touch. Put the stored value back, marked as a
     leftover, so it is visible and can be changed deliberately. */
  function setStatusValue(want) {
    var sel = $("x-status");
    if (!sel) return;
    // Drop the leftover from whichever deal was open before this one, so a
    // retired status cannot be picked for a deal that never had it.
    Array.prototype.slice.call(sel.querySelectorAll("option[data-legacy]"))
      .forEach(function (o) { o.parentNode.removeChild(o); });
    want = want || "Submitted";
    var known = Array.prototype.some.call(sel.options, function (o) { return o.value === want; });
    if (!known) {
      var opt = document.createElement("option");
      opt.value = want;
      opt.textContent = want + " (retired)";
      opt.setAttribute("data-legacy", "1");
      sel.insertBefore(opt, sel.firstChild);
    }
    sel.value = want;
  }

  /* Statuses that mean the policy went in force, so the issued date is
     required. "Active" is retired from the dropdown but kept here: a deal
     saved under it before still needs its date. */
  var ISSUED_STATUSES = ["Issued", "Active", "Chargeback"];

  function hasIssued() { return ISSUED_STATUSES.indexOf($("x-status").value) >= 0; }

  function policyProblems(nameOk) {
    var out = [];
    function need(id, label) {
      var el = $(id);
      var v = el ? String(el.value || "").trim() : "";
      var ok = el && el.type === "number" ? (num(v) != null && num(v) > 0) : v !== "";
      if (!ok) out.push({ id: id, label: label });
    }
    if (nameOk === false) out.push({ id: "c-name", label: "Name" });
    need("x-carrier", "Carrier");
    need("x-type", "Policy type");
    need("x-monthly", "Monthly premium");
    need("x-ap", "AP");
    if (isEarnedPay()) {
      need("x-com-monthly", "Monthly commission");
      need("x-payday", "Pays on the");
    } else {
      need("x-com", "Commission");
    }
    if (hasIssued()) need("x-issued-date", "Issued date");
    return out;
  }

  /* Say what is missing and put the cursor in the first one, rather than an
     alert that names a field you then have to go hunting for. */
  function showPolicyProblems(probs) {
    var box = $("formMiss");
    document.querySelectorAll(".field.missing").forEach(function (f) {
      f.classList.remove("missing");
    });
    if (!probs.length) { if (box) box.hidden = true; return false; }
    probs.forEach(function (p) {
      var el = $(p.id), f = el && el.closest(".field");
      if (f) f.classList.add("missing");
    });
    if (box) {
      box.hidden = false;
      box.textContent = "Still needed: " +
        probs.map(function (p) { return p.label; }).join(", ") + ".";
    }
    var first = $(probs[0].id);
    if (first) { first.focus(); if (first.scrollIntoView) first.scrollIntoView({ block: "center" }); }
    return true;
  }

  /* The two conditional markers, kept in step with the status and pay shape so
     the form says what it wants before you hit Save rather than after. */
  function syncRequiredMarks() {
    var ir = $("xIssuedReq"), io = $("xIssuedOpt"), pr = $("xPayDayReq");
    var issued = hasIssued();
    if (ir) ir.hidden = !issued;
    if (io) io.hidden = issued;
    var earned = isEarnedPay();
    if (pr) pr.hidden = !earned;
    // Only a paid-as-earned deal has a payment cycle to land on a given day,
    // so the box has nothing to say on an advanced one.
    var pf = $("xPayDayField");
    if (pf) pf.hidden = !earned;
  }

  function syncPayAs() {
    var earned = isEarnedPay();
    var cf = $("xComField"), mf = $("xMonthlyField");
    if (cf) cf.hidden = earned;
    if (mf) mf.hidden = !earned;
    // No advance means no advance figure. Clearing it keeps the deal honest:
    // every month total reads from the schedule, and a leftover lump here
    // would pay itself out at issue on top of the twelve monthly payments.
    if (earned) $("x-com").value = "";
    else { $("x-com-monthly").value = ""; $("x-payday").value = ""; }
    recalcCommission();
  }

  function recalcCommission() {
    var noteEl = $("xComNote");
    if (!window.CompCalc) return;
    var q = CompCalc.quote({
      carrier: $("x-carrier").value, product: $("x-policy").value,
      level: contractLevel(), ap: $("x-ap").value, target: $("x-target").value
    });
    var n = CompCalc.note(q, money);
    if (noteEl) {
      noteEl.textContent = n.text;
      noteEl.className = "com-note" + (n.warn ? " warn" : "");
    }

    if (isEarnedPay()) {
      // One month of first-year commission: the nine-month advance over nine.
      // Taken from the uncapped figure, because the $2,500 cap is a limit on
      // what is advanced and there is no advance here.
      var mEl = $("x-com-monthly"), mNote = $("xMonthlyNote");
      var per = (!q.miss && q.full != null) ? q.full / 9 : null;
      if (per != null && (mEl.value === "" || monthlyAutoFilled)) {
        mEl.value = per.toFixed(2);
        monthlyAutoFilled = true;
      }
      if (mNote) {
        var typed = num(mEl.value) || 0;
        mNote.textContent = typed
          ? "auto · " + money(typed) + " × 12 months = " + money(typed * 12) + " first year"
          : (q.miss ? n.text : "");
        mNote.className = "com-note";
      }
      pendingFull = null;
      return;
    }

    if (q.miss) return;
    var comEl = $("x-com");
    if (q.needsTarget && comAutoFilled) comEl.value = "";
    if (q.amount != null && (comEl.value === "" || comAutoFilled)) {
      comEl.value = q.amount.toFixed(2);
      comAutoFilled = true;
    }
    pendingFull = q.full;
  }

  /* The policy-only path reuses the same sheet with the client half hidden. */
  function openPolicySheet(d, clientId) {
    editingId = null;
    fillDealForm(d, clientId);
    var c = clientId ? clientById(clientId) : null;
    $("dealForClient").innerHTML = c ? "For <b>" + esc(c.name) + "</b>" : "";
    $("clientFormTitle").textContent = d ? "Edit policy" : "Add a policy";
    $("clientSubmit").textContent = d ? "Save policy" : "Add policy";
    $("policySectionTitle").textContent = "Policy";
    applyMode("policy");
    openSheet("x-carrier");
  }

  function fillDealForm(d, clientId) {
    dealEditingId = d ? d.id : null;
    cbWasUndated = !!(d && d.status === "Chargeback" && !d.cbDate);
    dealClientId = clientId || (d && d.clientId) || null;
    comAutoFilled = false;
    pendingFull = d ? (num(d.com) || 0) + (num(d.comBalance) || 0) || null : null;

    $("x-date").value = d ? d.date || todayStr() : todayStr();
    $("x-carrier").value = d ? d.carrier || "" : "";
    $("x-policy").value = d ? d.policy || "" : "";
    $("x-policynum").value = d ? d.policyNumber || "" : "";
    $("x-type").value = d ? (d.type || (window.PolicyType ? PolicyType.of(d.carrier, d.policy) : "") || "") : "";
    // An existing deal's saved type is a choice already made.
    typeAutoFilled = d && d.type ? "locked" : false;
    $("x-ap").value = d && d.ap != null ? d.ap : "";
    $("x-target").value = d && d.target != null ? d.target : "";
    $("x-face").value = d && d.face != null ? d.face : "";
    $("x-monthly").value = d && d.monthly != null ? d.monthly : "";
    $("x-payas").value = d && d.payAs === "earned" ? "earned" : "advance";
    $("x-com").value = d && d.com != null ? d.com : "";
    $("x-com-monthly").value = d && d.comMonthly != null ? d.comMonthly : "";
    $("x-payday").value = d && d.payDay != null ? d.payDay : "";
    monthlyAutoFilled = false;
    setStatusValue((d && d.status) || "Submitted");
    $("x-lead").value = d ? d.lead || "" : "";
    $("x-issued-date").value = d ? d.issuedDate || "" : "";
    $("x-notes").value = d ? d.notes || "" : "";
    $("x-cb-date").value = d ? d.cbDate || "" : "";
    $("x-cb-amount").value = d && d.cbAmount != null ? d.cbAmount : "";

    refreshDealLists();
    syncTargetField();
    syncPayAs();
    syncPayDayNote();
    syncChargebackFields();
    apAutoFilled = false;
    if ($("xApNote")) $("xApNote").textContent = "";
    /* An older deal may have a monthly premium and no AP, from before the two
       were linked. Derive it on open rather than making him retype what the
       monthly already says -- it only fills a blank, so a real AP that differs
       from twelve times the monthly (an annual-pay discount) is left alone. */
    syncApFromMonthly();
    syncRequiredMarks();
    showPolicyProblems([]);
    syncPolicyType();
    recalcCommission();
  }

  /* Reads the policy half of the form into a deal record. Returns null when
     the section is blank, so "Add deal" can be used for a client you have
     taken details for but not yet written. */
  function readPolicy(client) {
    var touched = ["x-carrier", "x-policy", "x-policynum", "x-type", "x-ap", "x-face",
                   "x-monthly", "x-com", "x-com-monthly", "x-lead", "x-notes"]
      .some(function (id) { return String($(id).value || "").trim() !== ""; });
    if (!touched) return null;

    /* The deal as it stands, for the flags the form no longer carries. */
    var existing = dealEditingId
      ? (state().deals || []).find(function (x) { return x.id === dealEditingId; })
      : null;

    var earned = isEarnedPay();
    var adv = earned ? null : num($("x-com").value);
    var cb = $("x-status").value === "Chargeback";
    // The balance above the advance cap is still owed, just paid as the
    // client pays, so it is kept on the deal rather than thrown away.
    var balance = (adv != null && pendingFull != null && pendingFull > adv)
      ? Number((pendingFull - adv).toFixed(2)) : null;

    return {
      date: $("x-date").value || todayStr(),
      client: client.name,
      clientId: client.id,
      carrier: $("x-carrier").value.trim(),
      policy: $("x-policy").value.trim(),
      policyNumber: $("x-policynum").value.trim(),
      type: $("x-type").value,
      ap: num($("x-ap").value),
      target: num($("x-target").value),
      face: num($("x-face").value),
      monthly: num($("x-monthly").value),
      com: adv,
      comBalance: earned ? null : balance,
      payAs: earned ? "earned" : "advance",
      comMonthly: earned ? num($("x-com-monthly").value) : null,
      payDay: payDayValue(),
      status: $("x-status").value,
      lead: $("x-lead").value.trim(),
      issuedDate: $("x-issued-date").value,
      notes: $("x-notes").value.trim(),
      /* Paid and requirements are toggled from the deal row, not here --
         they are one-click facts, not something worth opening a form for.
         Carried through on save so editing a deal never silently clears
         them. */
      paid: !!(existing && existing.paid),
      reqs: !!(existing && existing.reqs),
      // Blank means "the whole advance" rather than zero, so it is stored as
      // null and HubDebt falls back to the commission. An explicit 0 is kept.
      cbDate: cb ? ($("x-cb-date").value || "") : "",
      cbAmount: cb ? num($("x-cb-amount").value) : null
    };
  }

  /* Toggle one flag on one deal, from wherever its row is drawn.
     Three views can show the same deal at once -- the book, the month table
     and the client sheet -- so every one of them is refreshed, and every
     button for that deal gets the new state whether or not its view redraws. */
  function toggleFlag(dealId, flag) {
    if (flag !== "paid" && flag !== "reqs") return;      // nothing else is togglable
    var now = null;
    S.commit(function (doc) {
      var d = (doc.deals || []).find(function (x) { return x.id === dealId; });
      if (!d) return;
      d[flag] = !d[flag];
      now = d[flag];
    });
    if (now === null) return;                            // no such deal

    Array.prototype.forEach.call(
      document.querySelectorAll('[data-flag-deal="' + (window.CSS && CSS.escape ? CSS.escape(dealId) : dealId) + '"]'),
      function (b) {
        if (b.getAttribute("data-flag") === flag) b.setAttribute("aria-pressed", now ? "true" : "false");
      });

    renderMonthDeals();
    renderDetail();
  }

  function savePolicy(fields, existingId) {
    var id = existingId || S.uid();
    S.commit(function (doc) {
      var d = doc.deals.find(function (x) { return x.id === id; });
      if (!d) { d = { id: id }; doc.deals.push(d); }
      Object.keys(fields).forEach(function (k) { d[k] = fields[k]; });
    });
  }

  function addDealFor(clientId) { openPolicySheet(null, clientId); }

  /* Which client record a deal belongs to. A deal logged before the Clients
     page linked the two -- or imported from CSV -- carries only the client's
     name, so fall back to matching that name. Returns null when there is
     genuinely no record for them, which editing must still allow. */
  function ownerOf(d) {
    if (!d) return null;
    return clientById(d.clientId) || clientByName(d.client) || null;
  }

  /* ---------- arriving from a "View" link on the PNL page ----------

     clients.html?deal=<id> opens that policy's sheet. The id is read once at
     load; the deal itself may not be in hand yet, because the cloud pull can
     land after the first render, so this is retried on every state change
     until the deal turns up and then forgotten. */
  var pendingDealId = (function () {
    try { return new URLSearchParams(location.search).get("deal") || ""; }
    catch (e) { return ""; }
  })();

  function openPendingDeal() {
    if (!pendingDealId) return;
    var want = pendingDealId;
    var found = (state().deals || []).some(function (d) { return d && d.id === want; });
    if (!found) return;                       // not loaded yet, or no such deal
    pendingDealId = "";
    /* Drop the query before opening, so a refresh or a back-navigation does
       not reopen the sheet over whatever the user moved on to. */
    try { history.replaceState(null, "", location.pathname); } catch (e) {}
    editDeal(want);
  }

  function editDeal(id) {
    var d = state().deals.find(function (x) { return x.id === id; });
    if (!d) return;
    var owner = ownerOf(d);
    openPolicySheet(d, owner ? owner.id : null);
  }

  function wireDealSheet() {
    ["x-carrier", "x-policy"].forEach(function (id) {
      $(id).addEventListener("input", function () {
        refreshDealLists(); syncTargetField(); syncPolicyType(); recalcCommission();
      });
    });
    ["x-ap", "x-target"].forEach(function (id) {
      $(id).addEventListener("input", recalcCommission);
    });
    // Typing an AP means you meant it, so stop deriving it from the monthly.
    $("x-ap").addEventListener("input", function () {
      apAutoFilled = false;
      var n = $("xApNote"); if (n) n.textContent = "";
    });
    $("x-monthly").addEventListener("input", syncApFromMonthly);
    // Typing a commission means you meant it; auto-fill stops overwriting it.
    $("x-com").addEventListener("input", function () { comAutoFilled = false; });
    $("x-payday").addEventListener("input", syncPayDayNote);
    $("x-issued-date").addEventListener("change", syncPayDayNote);
    $("x-com-monthly").addEventListener("input", function () {
      monthlyAutoFilled = false;
      recalcCommission();
    });
    $("x-payas").addEventListener("change", function () {
      syncPayAs(); syncRequiredMarks();
    });
    // Choosing a type by hand means you meant it; stop overwriting it.
    $("x-type").addEventListener("change", function () { typeAutoFilled = "locked"; });
    $("x-status").addEventListener("change", function () {
      syncChargebackFields(); syncRequiredMarks();
    });
    /* Once you have been told what is missing, filling it in should clear the
       complaint about it -- a banner that stays put while you fix things reads
       as a form that is still refusing you. */
    ["c-name", "x-carrier", "x-type", "x-monthly", "x-ap", "x-com",
     "x-com-monthly", "x-payday", "x-issued-date"].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.addEventListener("input", function () {
        if ($("formMiss") && $("formMiss").hidden) return;
        showPolicyProblems(policyProblems(!!$("c-name").value.trim()));
      });
    });
    $("x-cb-amount").addEventListener("input", syncChargebackNote);
    // Typing a date is what makes an old chargeback live; from then on the
    // field behaves normally.
    $("x-cb-date").addEventListener("change", function () {
      if (this.value) cbWasUndated = false;
      syncChargebackNote();
    });
    $("x-carrier").addEventListener("input", syncChargebackNote);

    $("dealDelete").addEventListener("click", function () {
      var id = dealEditingId;
      if (!id) return;
      var d = state().deals.find(function (x) { return x.id === id; });
      if (!d) return;
      if (!confirm("Delete this policy for " + (d.client || "this client") + "? It comes off the Deals board and your PNL too.")) return;
      S.commit(function (doc) {
        doc.deals = doc.deals.filter(function (x) { return x.id !== id; });
      });
      closeSheet();
      renderBook();
    });
  }

  /* ---------- wiring ---------- */

  function wire() {
    $("bookSearch").addEventListener("input", renderBook);

    $("prevDealMonth").addEventListener("click", function () {
      dealMonth = shiftMonth(dealMonth, -1); renderMonthDeals();
    });
    $("nextDealMonth").addEventListener("click", function () {
      dealMonth = shiftMonth(dealMonth, 1); renderMonthDeals();
    });

    // A row opens the policy for editing; the Edit button does the same, so
    // either lands in the right place.
    $("monthDealBody").addEventListener("click", function (ev) {
      var row = ev.target.closest("[data-open-deal]");
      var btn = ev.target.closest("[data-edit-deal]");
      var id = (btn && btn.getAttribute("data-edit-deal")) ||
               (row && row.getAttribute("data-open-deal"));
      if (id) editDeal(id);
    });
    $("clientAddBtn").addEventListener("click", addDeal);
    $("clientSheetClose").addEventListener("click", closeSheet);
    $("clientScrim").addEventListener("click", closeSheet);
    $("benAdd").addEventListener("click", function () {
      $("benRows").appendChild(benRow(null));
      benMeta();
    });

    $("bookBody").addEventListener("click", function (ev) {
      var btn = ev.target.closest("[data-edit-client]");
      if (btn) {
        // "" means a client with no policy yet: still open both halves, with
        // the policy side blank and ready.
        var rowDeal = btn.getAttribute("data-edit-row-deal");
        editClient(btn.getAttribute("data-edit-client"), rowDeal == null ? undefined : rowDeal);
        return;
      }
      var tr = ev.target.closest("tr[data-client]");
      if (!tr) return;
      openRecord(tr.getAttribute("data-client"));
    });

    $("clientDetail").addEventListener("click", function (ev) {
      var rev = ev.target.closest("[data-reveal]");
      if (rev) { toggleReveal(rev.getAttribute("data-reveal")); return; }
      var ed = ev.target.closest("[data-edit-deal]");
      if (ed) { editDeal(ed.getAttribute("data-edit-deal")); return; }
      var btn = ev.target.closest("[data-edit-client]");
      if (btn) { editClient(btn.getAttribute("data-edit-client")); return; }
      if (ev.target.closest("#csAddDeal")) { addDealFor(viewingId); return; }
      if (ev.target.closest("#clientClose")) { closeRecord(); }
    });

    // Escape closes whatever is on top: the deal sheet, then the client sheet,
    // then the record itself.
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if ($("clientSheet").classList.contains("show")) { closeSheet(); return; }
      if (!$("clientDetail").hidden) closeRecord();
    });

    wireDealSheet();

    $("clientForm").addEventListener("submit", function (ev) {
      ev.preventDefault();

      /* Policy only: the client already exists and is not being edited. */
      if (sheetMode === "policy") {
        var existingDeal = dealEditingId
          ? state().deals.find(function (x) { return x.id === dealEditingId; })
          : null;
        var owner = dealClientId ? clientById(dealClientId) : null;
        /* Editing a policy whose client record is missing used to be refused
           outright, which locked you out of your own deals -- anything logged
           before the two were linked, or imported, has no clientId. Keep the
           name that is already on the deal and save it unlinked rather than
           turning an edit into a dead end. */
        if (!owner && existingDeal) {
          owner = { id: existingDeal.clientId || null, name: existingDeal.client || "" };
        }
        if (!owner) { alert("Open a client first, then add the policy to their record."); return; }
        // The client already exists in this mode, so the name is theirs.
        if (showPolicyProblems(policyProblems(true))) return;
        var pol = readPolicy(owner);
        if (!pol) { alert("Fill in at least the carrier or the premium before saving this policy."); return; }
        savePolicy(pol, dealEditingId);
        if (pol.date) dealMonth = pol.date.slice(0, 7);
        closeSheet();
        renderBook();
        return;
      }

      var name = $("c-name").value.trim();
      /* A policy being saved in this mode has to clear the same bar as one
         saved on its own -- otherwise the rules depend on which door you came
         in by, and the gaps land in the book either way. */
      if (sheetMode === "deal" || sheetMode === "both") {
        if (showPolicyProblems(policyProblems(!!name))) return;
      } else if (!name) {
        if (showPolicyProblems([{ id: "c-name", label: "Name" }])) return;
      }
      if (!name) return;

      var existing = clientByName(name);
      var id = editingId;

      if (sheetMode === "client" || sheetMode === "both") {
        // Two records with one name would split a person's policies in half,
        // which is the one thing a book of business must never do.
        if (existing && existing.id !== editingId) {
          alert("You already have a client called " + existing.name + ". Open that record instead.");
          return;
        }
      } else if (existing) {
        /* Adding a deal under a name already on the book is the normal way a
           repeat sale gets logged, so it attaches to that record instead of
           refusing. Their details are only filled in where blank -- a name
           typed with an empty phone box must never wipe the number on file. */
        id = existing.id;
      }

      var fields = {
        name: name,
        dob: $("c-dob").value,
        phone: $("c-phone").value.trim(),
        email: $("c-email").value.trim(),
        address: $("c-address").value.trim(),
        notes: $("c-notes").value.trim(),
        medicalNotes: $("c-medical").value.trim(),
        financialNotes: $("c-financial").value.trim(),
        ssn: $("c-ssn").value.trim(),
        bank: {
          name: $("c-bank-name").value.trim(),
          routing: $("c-bank-routing").value.trim(),
          account: $("c-bank-account").value.trim()
        },
        beneficiaries: readBeneficiaries()
      };
      var attaching = sheetMode === "deal" && !!existing;
      if (!id) id = S.uid();

      // Written as a function of the document so the store can replay it onto
      // the live cloud copy -- a deal logged elsewhere a moment ago survives.
      S.commit(function (doc) {
        var c = doc.clients.find(function (x) { return x.id === id; });
        if (!c) { c = { id: id, createdAt: todayStr(), beneficiaries: [] }; doc.clients.push(c); }
        Object.keys(fields).forEach(function (k) {
          var v = fields[k];
          if (attaching) {
            if (k === "bank") {
              c.bank = c.bank || {};
              Object.keys(v).forEach(function (bk) { if (v[bk] && !c.bank[bk]) c.bank[bk] = v[bk]; });
              return;
            }
            if (k === "beneficiaries") {
              if (v.length && !(c.beneficiaries || []).length) c.beneficiaries = v;
              return;
            }
            if (!v || c[k]) return;      // only fill the gaps
          }
          c[k] = v;
        });
        // The name on past deals follows the record, so fixing a spelling fixes
        // it everywhere rather than leaving the old one in the deals table.
        doc.deals.forEach(function (d) { if (d.clientId === id) d.client = c.name; });
      });

      if (sheetMode === "deal" || sheetMode === "both") {
        var client = clientById(id);
        var deal = client && readPolicy(client);
        if (deal) {
          // In "both" this updates the policy the row was showing; with no
          // policy yet, dealEditingId is null and it creates their first.
          savePolicy(deal, dealEditingId);
          // Follow the policy to its own month, so one dated for last month
          // does not look like it failed to save.
          if (deal.date) dealMonth = deal.date.slice(0, 7);
        }
      }

      closeSheet();
      renderBook();
    });

    $("clientDelete").addEventListener("click", function () {
      var c = editingId ? clientById(editingId) : null;
      if (!c) return;
      var id = c.id, n = dealsForClient(id).length;
      if (!confirm("Delete " + c.name + "? Their contact details, notes, "
                   + "sensitive details and beneficiaries are removed." +
                   (n ? " Their " + n + " deal" + (n === 1 ? "" : "s") + " stay on the board with the name intact." : ""))) return;
      S.commit(function (doc) {
        doc.deals.forEach(function (d) { if (d.clientId === id) d.clientId = null; });
        doc.clients = doc.clients.filter(function (x) { return x.id !== id; });
      });
      if (viewingId === id) viewingId = null;
      closeSheet();
      renderBook();
    });
  }

  /* ---------- boot ---------- */

  S.boot({
    onStatus: function (txt, cls) {
      var el = $("syncPill");
      if (!el) return;
      if (!txt) { el.style.display = "none"; return; }
      el.style.display = "";
      el.textContent = txt;
      el.className = "sync-pill" + (cls ? " " + cls : "");
    },
    onAuth: function (user) {
      $("acctBox").classList.add("show");
      $("acctEmail").textContent = user.email || "";
      // Same hook every other page uses. Without it this page read prefs from
      // localStorage only, so the theme, accent and agency name you set
      // anywhere else simply were not here.
      if (window.HubPrefs && S.client) {
        HubPrefs.attachCloud(S.client, user.id).then(function () {
          if (window.HubSettings) HubSettings.refresh();
        }, function () {});
      }
      revealTabs(user);
    },
    // There is one session across the hub, so no sign-in form here: the Deals
    // page owns that, and sending them there avoids a second copy of auth.
    onSignedOut: function () { location.replace("pnl.html"); },
    onReady: function () { dealMonth = thisMonth(); wire(); renderBook(); openPendingDeal(); }
  });

  /* Capture phase on purpose: the rows these buttons sit in open the deal
     when clicked, and those handlers are on the containers. Catching the
     click on the way down is what stops a toggle also opening a form. */
  document.addEventListener("click", function (ev) {
    var btn = ev.target.closest && ev.target.closest("[data-flag-deal]");
    if (!btn) return;
    ev.preventDefault();
    ev.stopPropagation();
    toggleFlag(btn.getAttribute("data-flag-deal"), btn.getAttribute("data-flag"));
  }, true);

  S.onChange(function () { renderBook(); openPendingDeal(); });

  function revealTabs(user) {
    var sb = S.client;
    if (!sb) return;
    sb.from("agency_members").select("agency_id").eq("agent_id", user.id).limit(1)
      .then(function (r) {
        if (!r.error && r.data && r.data.length) {
          var t = document.getElementById("boardTab"); if (t) t.style.display = "";
        }
      }, function () {});
    sb.from("agencies").select("id").eq("owner_id", user.id).maybeSingle()
      .then(function (r) {
        if (!r.error && r.data) {
          var o = document.getElementById("ownerTab"); if (o) o.style.display = "";
          var b = document.getElementById("boardTab"); if (b) b.style.display = "";
        }
      }, function () {});
  }
})();
