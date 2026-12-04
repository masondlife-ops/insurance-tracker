/* ============================================================================
   hub-forgot.js -- "Forgot your password?" on the login gate.

   The hub is invite-only, so there is no self-signup to fall back on: an agent
   who forgets their password has no way back in without the owner resetting it
   by hand. This adds the one route out.

   It deliberately does not reach into any page's auth code. Four pages have a
   login gate (PNL, Carrier links, Leaderboard, Agency) and each keeps its own
   Supabase client inside a closure, so there is nothing shared to borrow.
   Sending a reset needs no session, so this makes its own throwaway client
   from window.HUB_CLOUD and leaves every page's own client alone.

   The email lands on the site root, which redirects to pnl.html carrying the
   token in the #fragment; pnl.html reads type=recovery and puts up the
   "choose a new password" screen. That is the same path an invite takes.
   ========================================================================== */
(function (global) {
  "use strict";

  var cfg = global.HUB_CLOUD || {};
  if (!cfg.url || !cfg.anonKey) return;          // local-only mode, nothing to reset

  var form = document.getElementById("authForm");
  var emailEl = document.getElementById("authEmail");
  var errEl = document.getElementById("authErr");
  if (!form || !emailEl || !errEl) return;       // page has no login gate

  var sending = false;

  var wrap = document.createElement("div");
  wrap.className = "auth-switch";
  wrap.style.marginTop = "10px";

  var link = document.createElement("a");
  link.id = "authForgot";
  link.href = "#";
  link.textContent = "Forgot your password?";
  link.style.cursor = "pointer";
  wrap.appendChild(link);
  form.appendChild(wrap);

  /* The SDK is loaded on demand by each page, so it may not be there yet when
     this runs. Wait for it rather than loading a second copy. */
  function withClient(cb) {
    var tries = 0;
    (function wait() {
      if (global.supabase && global.supabase.createClient) {
        cb(global.supabase.createClient(cfg.url, cfg.anonKey));
        return;
      }
      if (++tries > 100) {                       // ~10s; the page is offline or blocked
        errEl.textContent = "Can't reach the server. Check your connection and try again.";
        return;
      }
      setTimeout(wait, 100);
    })();
  }

  link.addEventListener("click", function (ev) {
    ev.preventDefault();
    if (sending) return;

    var email = (emailEl.value || "").trim();
    if (!email || email.indexOf("@") < 0) {
      errEl.textContent = "Type your email address above first, then tap this again.";
      emailEl.focus();
      return;
    }

    sending = true;
    errEl.textContent = "";
    link.textContent = "Sending…";

    withClient(function (sb) {
      sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + "/" })
        .then(function (res) {
          sending = false;
          link.textContent = "Forgot your password?";
          if (res && res.error) { errEl.textContent = res.error.message; return; }
          /* Supabase answers the same way whether or not the address has an
             account, so that nobody can use this to find out who is a member.
             The wording has to match that: never "we sent you an email". */
          errEl.textContent = "If that address has an account, a reset link is on its way. Check your spam folder too.";
        }, function () {
          sending = false;
          link.textContent = "Forgot your password?";
          errEl.textContent = "Couldn't send that just now. Try again in a moment.";
        });
    });
  });
})(window);
