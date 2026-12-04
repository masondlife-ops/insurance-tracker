/* ============================================================================
   export-book.js -- the whole book of business, clients and all, as one CSV.

   The PNL page already had an Export CSV, but it exports the month you happen
   to be looking at and carries no client details. Taking a book somewhere else
   meant clicking back through every month, collecting a pile of files, and
   still not having a single phone number. This is the one file version.

   It is a FLAT table on purpose: one row per policy, with that client's
   details repeated on it. Repetition is the point -- you can open it, sort by
   carrier, filter by status, mail-merge it, or import it somewhere else, none
   of which works on a file split into sections. A client with no policy yet
   still gets a row, so nobody is lost for want of a deal.

   It contains SSNs and bank details, because that is what was asked for and
   what "all the client information" means. The caller decides whether to
   include them; nothing here hides anything by itself.

   No DOM and no app state: hand it deals and clients, get back text. So the
   awkward parts -- a name with a comma in it, a client with three
   beneficiaries, a deal whose client was deleted -- are tested rather than
   hoped about.
   ========================================================================== */
(function () {
  "use strict";

  /* RFC 4180: quote anything holding a quote, comma, or line break, and double
     the quotes inside. \r counts -- a value pasted from Word can carry one
     without a \n, and an unquoted one would split the row. */
  function cell(v) {
    var s = (v === null || v === undefined) ? "" : String(v);
    return /["\r\n,]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function normName(s) {
    return String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
  }

  function money(v) {
    if (v === null || v === undefined || v === "") return "";
    var n = Number(v);
    return isFinite(n) ? String(n) : "";
  }

  /* One readable cell rather than a numbered column per beneficiary, so the
     header stays the same shape whether somebody has one or five.
       "Jane Doe (Spouse, 50%); John Doe (Son, 50%)"  */
  function beneficiaries(c) {
    return ((c && c.beneficiaries) || []).map(function (b) {
      var bits = [];
      if (b.rel) bits.push(b.rel);
      if (b.type) bits.push(b.type);
      if (b.pct !== null && b.pct !== undefined && b.pct !== "") bits.push(b.pct + "%");
      if (b.dob) bits.push("b. " + b.dob);
      return (b.name || "(unnamed)") + (bits.length ? " (" + bits.join(", ") + ")" : "");
    }).join("; ");
  }

  var DEAL_COLS = [
    "Date written", "Effective date", "Status", "Client", "Carrier", "Product",
    "Policy no.", "Face amount", "Monthly premium", "Annual premium",
    "Target premium", "Commission", "Balance to come", "Lead type",
    "Paid", "Requirements done", "Policy notes"
  ];
  var CLIENT_COLS = [
    "Client date of birth", "Phone", "Email", "Address",
    "SSN", "Bank name", "Bank routing", "Bank account",
    "Beneficiaries", "Client notes", "Medical notes", "Financial notes",
    "Client since"
  ];

  function dealCells(d) {
    return [
      d.date || "", d.issuedDate || "", d.status || "", d.client || "",
      d.carrier || "", d.policy || "", d.policyNumber || "",
      money(d.face), money(d.monthly), money(d.ap), money(d.target),
      money(d.com), money(d.comBalance), d.lead || "",
      d.paid ? "Y" : "N", d.reqs ? "Y" : "N", d.notes || ""
    ];
  }

  function clientCells(c, withSensitive) {
    if (!c) return CLIENT_COLS.map(function () { return ""; });
    var bank = c.bank || {};
    return [
      c.dob || "", c.phone || "", c.email || "", c.address || "",
      withSensitive ? (c.ssn || "") : (c.ssn ? "[withheld]" : ""),
      withSensitive ? (bank.name || "") : (bank.name ? "[withheld]" : ""),
      withSensitive ? (bank.routing || "") : (bank.routing ? "[withheld]" : ""),
      withSensitive ? (bank.account || "") : (bank.account ? "[withheld]" : ""),
      beneficiaries(c), c.notes || "", c.medicalNotes || "", c.financialNotes || "",
      c.createdAt || ""
    ];
  }

  /* opts:
       deals, clients   straight out of the stored document
       sensitive        include SSN and bank details (default true)
       bom              lead with a byte-order mark (default true) so Excel on
                        Windows reads it as UTF-8 and does not mangle an
                        accented name. Everything else ignores it.

     Deals come first, newest last, each carrying its client's details. Any
     client with no deal follows, so a record entered but not yet sold to is
     still in the file. */
  function build(opts) {
    opts = opts || {};
    /* Filtered before anything else touches them. A null in the array -- which
       a half-finished import or an old record can leave behind -- used to
       throw inside the sort, and the export died with no file and nothing
       said. */
    var deals = (opts.deals || []).filter(Boolean);
    var clients = (opts.clients || []).filter(Boolean);
    var sensitive = opts.sensitive !== false;

    var byId = {}, byName = {};
    clients.forEach(function (c) {
      if (c.id) byId[c.id] = c;
      var k = normName(c.name);
      if (k && !byName[k]) byName[k] = c;       // first wins, as the app does
    });

    /* The app links a deal to a client by id, and falls back to matching the
       name when the link was never made. Same two steps here, or a deal
       written before the Clients tab existed would export with empty
       columns. */
    function clientFor(d) {
      if (d.clientId && byId[d.clientId]) return byId[d.clientId];
      return byName[normName(d.client)] || null;
    }

    deals.sort(function (a, b) {
      return String(a.date || "").localeCompare(String(b.date || ""));
    });

    var rows = [DEAL_COLS.concat(CLIENT_COLS)];
    var seen = {};

    deals.forEach(function (d) {
      var c = clientFor(d);
      if (c && c.id) seen[c.id] = true;
      rows.push(dealCells(d).concat(clientCells(c, sensitive)));
    });

    clients.forEach(function (c) {
      if (c.id && seen[c.id]) return;
      var blank = DEAL_COLS.map(function () { return ""; });
      blank[3] = c.name || "";                  // the Client column
      blank[2] = "No policy recorded";          // the Status column
      rows.push(blank.concat(clientCells(c, sensitive)));
    });

    var text = rows.map(function (r) { return r.map(cell).join(","); }).join("\r\n") + "\r\n";
    return (opts.bom === false ? "" : "﻿") + text;
  }

  function filename(when) {
    var d = when || new Date();
    var p = function (n) { return String(n).padStart(2, "0"); };
    return "book-of-business-" + d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + ".csv";
  }

  var api = { build: build, filename: filename, cell: cell,
              DEAL_COLS: DEAL_COLS, CLIENT_COLS: CLIENT_COLS, beneficiaries: beneficiaries };
  if (typeof globalThis !== "undefined") globalThis.ExportBook = api;
  if (typeof module === "object" && module && module.exports) module.exports = api;
})();
