/* ============================================================================
   hub-allstar.js -- the All Star OS connection, in the settings panel.

   The agency's tracker is the one you are obliged to fill in. This pulls what
   you typed there back into the hub so you only type it once.

   THREE THINGS THIS IS CAREFUL ABOUT

   1. The token goes in and never comes back. This page has NO privilege on
      allstar_tokens -- not select, not insert, nothing. It writes through
      allstar_token_set(), which takes the agent from auth.uid() itself, and
      it can only ask whether a row exists, never read one. That
      means there is no "show my token" and no way to repair a half-typed one:
      you paste a fresh one. That is the correct repair anyway, and it is the
      price of the token not being stealable from a browser.

   2. Nothing is applied until you have read it. The import returns a plan --
      what it would create, what blanks it would fill -- and stops there. You
      press Apply or you do not.

   3. The hub wins, always. An import may add a deal the hub has never seen and
      may fill a field left blank. It may never change a value already there.
      Where the two disagree the hub simply wins, silently -- the plan still
      carries those, but they are not shown, because a list nothing can act on
      is not worth the room. Your chargebacks,
      cancellations, commissions and carrier debt are not in All Star at all,
      and an import that could reach them would undo real work.

   Every client name here came from their server, which tags it untrusted. It
   is written with textContent, never as markup.
   ========================================================================== */
(function (global) {
  "use strict";

  var cfg = global.HUB_CLOUD || {};
  var state = { known: false, connected: false, when: "", plan: null, busy: "" , msg: "", err: false };
  var mountEl = null;

  function sb() { return global.HubStore ? global.HubStore.client : null; }
  function user() { return global.HubStore ? global.HubStore.user : null; }

  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;         // textContent: their text, never markup
    return e;
  }

  /* The hub's field names are the hub's business. A list of disagreements is
     read by somebody deciding which one is right, not by somebody reading
     code. */
  var LABEL = {
    client: "client", carrier: "carrier", policy: "product", type: "policy type",
    ap: "annual premium", monthly: "monthly premium", face: "face amount",
    date: "written date", issuedDate: "issue date", status: "status"
  };
  function label(f) { return LABEL[f] || f; }

  /* All Star reports the comp rate its chosen product earns, never the
     product. The comp guide maps the other way, so the rate names it. NEW
     DEALS ONLY -- see allstar-product.js for why a blank on an existing deal
     is not an invitation. Ambiguous or unknown leaves it blank. */
  /* The comp guide's own name for this carrier, where it has one. All Star
     says "National Life Group" and the guide says "NLG"; storing theirs
     leaves the deal unable to find its rates AND gives it an empty product
     dropdown on the form, which is a silent failure in two places at once.

     Where the guide has no entry for the company at all -- American Home
     Life, Elco, Chubb -- this returns "" and All Star's spelling is kept as
     it came. Nothing is invented. */
  function carrierFor(m) {
    var there = (m && m.carrier) || "";
    if (!there || !global.CarrierAlias) return there;
    return CarrierAlias.fromPage(there, global) || there;
  }

  function productFor(m) {
    if (!global.AllStarProduct || !m || m.policy) return m && m.policy || "";
    var level = global.HubContract ? HubContract.get() : null;
    if (level == null || level === "") return "";
    /* Looked up under the guide's name, not All Star's. */
    return AllStarProduct.fromPage(level, carrierFor(m), m.compPct, global) || "";
  }

  function money(n) {
    var v = Number(n);
    if (!isFinite(v) || !v) return "";
    return "$" + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function say(msg, bad) { state.msg = msg || ""; state.err = !!bad; refresh(); }
  function refresh() { if (global.HubSettings) global.HubSettings.refresh(); }

  /* ---- the account side -------------------------------------------------- */

  /* Whether a token exists, via a function that takes no arguments and reads
     auth.uid() itself -- there is no agent id here to tamper with. */
  function readStatus() {
    var c = sb();
    if (!c || !user()) { state.known = true; refresh(); return; }
    c.rpc("allstar_token_status").then(function (res) {
      var row = res && res.data && res.data[0];
      state.known = true;
      state.missing = false;
      state.connected = !!(row && row.connected);
      state.when = (row && row.updated_at) ? String(row.updated_at).slice(0, 10) : "";
      refresh();
    }, function () {
      /* The table or the function has not been created yet. Say that plainly
         rather than showing a Connect button that would fail on press. */
      /* Almost always the table has not been created yet. It could also be a
         dropped connection, so the panel offers a retry rather than latching
         into "not set up" until the page is reloaded. */
      state.known = true; state.connected = false; state.missing = true; refresh();
    });
  }

  function saveToken(token) {
    var c = sb(), u = user();
    if (!c || !u) return say("Sign in first.", true);

    state.busy = "saving"; say("");
    /* Through a function, not the table. The page has no privilege on
       allstar_tokens at all -- not select, not insert. allstar_token_set
       takes the agent from auth.uid() itself, so there is no user id to pass
       and none to get wrong. */
    c.rpc("allstar_token_set", { p_token: token })
      .then(function (res) {
        state.busy = "";
        if (res && res.error) return say("That would not save: " + res.error.message, true);
        state.connected = true;
        state.when = new Date().toISOString().slice(0, 10);
        say("Connected. Press Check for new deals when you like.");
      }, function (e) {
        state.busy = "";
        say("That would not save: " + (e && e.message ? e.message : "unknown error"), true);
      });
  }

  function disconnect() {
    var c = sb(), u = user();
    if (!c || !u) return;
    if (!global.confirm("Disconnect All Star?\n\nThe saved token is deleted. Nothing in the hub " +
                        "changes and no deals are removed. You can reconnect with a new token.")) return;
    c.rpc("allstar_token_clear").then(function (res) {
      if (res && res.error) return say("Could not disconnect: " + res.error.message, true);
      state.connected = false; state.plan = null; state.when = "";
      say("Disconnected.");
    });
  }

  /* ---- the import -------------------------------------------------------- */

  function check() {
    var c = sb();
    if (!c || !cfg.url) return say("Sign in first.", true);

    state.busy = "checking"; state.plan = null; say("Reading your All Star book…");
    c.auth.getSession().then(function (r) {
      var jwt = r && r.data && r.data.session && r.data.session.access_token;
      if (!jwt) throw new Error("Sign in again -- this browser has no current session.");
      return fetch(String(cfg.url).replace(/\/+$/, "") + "/functions/v1/allstar-import", {
        method: "POST",
        headers: { authorization: "Bearer " + jwt, "content-type": "application/json" },
        body: "{}"
      });
    }).then(function (res) {
      return res.json().then(function (body) { return { ok: res.ok, body: body }; });
    }).then(function (r) {
      state.busy = "";
      if (!r.ok) return say((r.body && r.body.error) || "The import could not be read.", true);
      state.plan = r.body;
      var n = (r.body.create || []).length;
      /* Only the link ids? That is not something to report as work. Flags are
         deliberately not counted here: they are not shown, so a run carrying
         nothing but flags has nothing to show, and must still say so rather
         than render an empty panel. */
      var f = 0;
      (r.body.fill || []).forEach(function (x) {
        Object.keys(x.fields || {}).forEach(function (k) { if (k !== "allstarId") f++; });
      });
      if (!n && !f) {
        return say("Nothing new — all " + r.body.counts.records +
                   " of your All Star deals are already in the hub.");
      }
      say("");
    }, function (e) {
      state.busy = "";
      say(e && e.message ? e.message : "The import could not be read.", true);
    });
  }

  /* Apply only what the rule allows: new deals, and blanks filled. Flags are
     never applied, by anything, including this. */
  function apply() {
    var plan = state.plan;
    if (!plan || !global.HubStore) return;
    var created = (plan.create || []).length, filled = 0;
    /* Counted the way the list shows it: the link id is not a field the
       agent left blank, so it is not one of the changes being approved. */
    (plan.fill || []).forEach(function (f) {
      Object.keys(f.fields || {}).forEach(function (k) { if (k !== "allstarId") filled++; });
    });

    if (!global.confirm(
      "Apply this?\n\n" +
      created + " new deal" + (created === 1 ? "" : "s") + " added\n" +
      filled + " blank field" + (filled === 1 ? "" : "s") + " filled\n" +
      (plan.linked ? plan.linked + " deal" + (plan.linked === 1 ? "" : "s") + " linked to All Star\n" : "") +
      "\nNothing already in the hub is changed.")) return;

    HubStore.commit(function (s) {
      s.deals = s.deals || [];

      (plan.create || []).forEach(function (m) {
        s.deals.push({
          id: HubStore.uid(),
          allstarId: m.allstarId || "",
          client: m.client || "", carrier: carrierFor(m), policy: productFor(m),
          policyNumber: m.policyNumber || "",
          type: m.type || "", ap: m.ap || "", monthly: m.monthly || "", face: m.face || "",
          com: "", comBalance: "", lead: "",
          status: m.status || "Submitted",
          date: m.date || "", issuedDate: m.issuedDate || "",
          paid: false
        });
      });

      (plan.fill || []).forEach(function (f) {
        var d = s.deals.filter(function (x) { return x.id === f.dealId; })[0];
        if (!d) return;
        Object.keys(f.fields || {}).forEach(function (k) {
          /* Blank-only, checked again here. The plan was built a moment ago
             against a copy of the deals; this is the live document. */
          var here = d[k];
          if (here === "" || here == null) d[k] = f.fields[k];
        });
      });
    });

    var linked = plan.linked || 0;
    state.plan = null;

    /* "0 added, 0 filled in" after linking five deals is a daft thing to
       say. Report what actually happened. */
    var said = [];
    if (created) said.push(created + " deal" + (created === 1 ? "" : "s") + " added");
    if (filled)  said.push(filled + " blank" + (filled === 1 ? "" : "s") + " filled");
    if (linked)  said.push(linked + " linked to All Star");
    say(said.length ? ("Done — " + said.join(", ") + ".") : "Nothing needed changing.");
  }

  /* ---- what it looks like ------------------------------------------------ */

  function planView(wrap) {
    var p = state.plan;
    if (!p) return;

    var box = el("div");
    box.style.cssText = "margin-top:10px;max-height:300px;overflow-y:auto;";

    function group(title, rows) {
      if (!rows.length) return;
      var h = el("div", null, title);
      h.style.cssText = "font-size:12px;font-weight:600;margin:10px 0 4px;";
      box.appendChild(h);
      rows.forEach(function (r) {
        var line = el("div", null, r);
        line.style.cssText = "font-size:12px;color:var(--text-secondary);padding:3px 0;" +
                             "border-bottom:1px solid var(--border);";
        box.appendChild(line);
      });
    }

    group("New deals (" + (p.create || []).length + ")", (p.create || []).map(function (m) {
      var prod = productFor(m);
      return (m.client || "unnamed") + " — " + (m.carrier || "no carrier") +
             (prod ? ", " + prod : "") +
             (m.ap ? ", " + money(m.ap) + " AP" : "") + (m.date ? ", " + m.date : "");
    }));

    /* allstarId is the link id, not a field anybody typed or cares about.
       Writing it is what makes the NEXT import match by id instead of by
       name, so it is applied -- but it belongs in a one-line count, not as a
       row per deal in a list of changes to review. */
    var realFills = (p.fill || []).map(function (f) {
      var keys = Object.keys(f.fields || {}).filter(function (k) { return k !== "allstarId"; });
      return { client: f.client, keys: keys };
    }).filter(function (f) { return f.keys.length; });

    group("Blanks filled (" + realFills.length + ")", realFills.map(function (f) {
      return (f.client || "a deal") + " — " + f.keys.map(label).join(", ");
    }));



    wrap.appendChild(box);

    /* Disagreements are deliberately NOT shown. They are never applied by
       anything, so they were a list you could not act on, in a panel whose
       job is "a deal you entered in All Star turns up here". The plan still
       carries them if they are ever wanted again. */

    /* Link ids are worth writing -- they are what makes the next check match
       on the record instead of the client's name -- but they are invisible,
       so a button over an empty list has to say what it is for. It shows up
       once and then never again, because the links persist. */
    var linksOnly = !(p.create || []).length && !realFills.length && !!p.linked;

    if ((p.create || []).length || realFills.length || linksOnly) {
      var act = el("div", "hs-row");
      act.style.marginTop = "10px";
      var n = (p.create || []).length;
      var btn = el("button", "btn small",
        n ? ("Add " + n + " deal" + (n === 1 ? "" : "s") + " to the hub")
          : (linksOnly ? ("Link " + p.linked + " deal" + (p.linked === 1 ? "" : "s") + " to All Star")
                       : "Apply"));
      btn.type = "button";
      btn.onclick = apply;
      act.appendChild(btn);
      var no = el("button", "btn small secondary", "Not now");
      no.type = "button";
      no.onclick = function () { state.plan = null; say(""); };
      act.appendChild(no);
      wrap.appendChild(act);
    }


  }

  function render(wrap) {
    if (!global.HubStore || !sb() || !user()) {
      wrap.appendChild(el("div", "hs-note", "Sign in to connect the agency tracker."));
      return;
    }
    if (!state.known) {
      wrap.appendChild(el("div", "hs-note", "Checking…"));
      readStatus();
      return;
    }
    if (state.missing) {
      wrap.appendChild(el("div", "hs-note",
        "The connection table has not been created in Supabase yet. Run supabase-allstar-setup.sql " +
        "in the SQL editor, then press Check again."));
      var again = el("div", "hs-row");
      var rb = el("button", "btn small secondary", "Check again");
      rb.type = "button";
      rb.onclick = function () { state.known = false; state.missing = false; refresh(); };
      again.appendChild(rb);
      wrap.appendChild(again);
      return;
    }

    if (!state.connected) {
      wrap.appendChild(el("div", "hs-note",
        "Paste a connection token from All Star OS (Settings, Connections, Create token) and the hub " +
        "can read the deals you entered there. It only reads: nothing the hub does changes anything " +
        "in All Star, because their connection offers no way to write a client record."));

      var row = el("div", "hs-row");
      row.style.marginTop = "10px";
      var input = document.createElement("input");
      input.type = "password";                    // not secret from you, but not shoulder-readable
      input.className = "wide";
      input.placeholder = "asai_…";
      input.setAttribute("aria-label", "All Star connection token");
      input.autocomplete = "off";
      input.spellcheck = false;
      row.appendChild(input);
      wrap.appendChild(row);

      var act = el("div", "hs-row");
      var btn = el("button", "btn small", state.busy === "saving" ? "Saving…" : "Connect");
      btn.type = "button";
      btn.disabled = state.busy === "saving";
      btn.onclick = function () {
        var v = input.value.trim();
        if (!v) return say("Paste the token first.", true);
        saveToken(v);
      };
      act.appendChild(btn);
      wrap.appendChild(act);

      wrap.appendChild(el("div", "hs-note",
        "Once saved it cannot be read back — not by this page and not by any other. The hub stores " +
        "it where only the import function can reach it, so a flaw in the hub's pages cannot leak " +
        "your All Star book. If you lose it, paste a new one."));
    } else {
      wrap.appendChild(el("div", "hs-note",
        "Connected" + (state.when ? " since " + state.when : "") +
        ". Deals you enter in All Star turn up here."));

      /* Look as soon as the panel opens, once per page load. Pressing a
         button to find out whether there is anything to find out is the
         kind of step that stops a feature being used. */
      if (!state.looked && !state.plan && state.busy !== "checking") {
        state.looked = true;
        setTimeout(check, 0);
      }

      var act2 = el("div", "hs-row");
      act2.style.marginTop = "10px";
      var go = el("button", "btn small", state.busy === "checking" ? "Reading…" : "Check again");
      go.type = "button";
      go.disabled = state.busy === "checking";
      go.onclick = check;
      act2.appendChild(go);
      var off = el("button", "btn small secondary", "Disconnect");
      off.type = "button";
      off.onclick = disconnect;
      act2.appendChild(off);
      wrap.appendChild(act2);

      planView(wrap);
    }

    if (state.msg) {
      var m = el("div", "hs-note", state.msg);
      if (state.err) m.style.color = "var(--danger)";
      wrap.appendChild(m);
    }
  }

  var API = {
    section: function () { return { title: "All Star OS", order: 60, render: render }; },
    check: check
  };

  global.HubAllStar = API;

  if (global.HubSettings && typeof global.HubSettings.register === "function") {
    global.HubSettings.register(API.section());
  }
})(window);
