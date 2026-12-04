/* ============================================================================
   calendar -- the private follow-up feed.

   Answers one GET:

     /functions/v1/calendar?t=<token>   ->  text/calendar

   Google Calendar, Apple Calendar and Outlook all subscribe to a URL and
   re-read it on their own. None of them can sign in, so the URL itself is the
   credential: a 256-bit random token the agent generates in the hub and can
   replace whenever they like, which is what makes a leaked link recoverable.

   Worth being plain about: the feed URL is a password. Anyone holding it can
   read that agent's follow-ups and the client names on them. That is how every
   calendar subscription on every service works. The hub says so beside the
   link, and replacing the token kills the old URL at once.

   Deliberately NOT here:
     - No writes. This never changes a row. Ticking a follow-up off in Google
       does not reach the hub; a subscribed calendar is read-only by Google's
       design, not by a choice made here.
     - No session, no cookie, no anon key. The token is the only way in.
     - No schema change. The token lives in the prefs the agent already has.

   This file is plumbing only. Everything that could be wrong -- the token
   check, which follow-ups the calendar carries, the response headers -- is in
   feed.js, so it can be tested in Node without a container. The rules, the
   policy types and the calendar format are the same files the hub's own pages
   load, so a follow-up in the calendar is the same follow-up the Requirements
   page shows.
   ========================================================================== */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import "../../../followup-rules.js";
import "../../../policy-type.js";
import "../../../ics.js";
import "../../../feed.js";

const G = globalThis as any;
const Feed = G.HubFeed;

/* The service role key, because there is no logged-in user to scope RLS to.
   That is what makes feed.js's token check the only thing standing between a
   request and one agent's data. */
const sb = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } }
);

const db = {
  async findUserByToken(token: string) {
    /* Matched with ->> so the comparison is on the text of the field. The
       client parameterises the value; it is never spliced into SQL.
       limit(2) on purpose: two rows would mean two agents share a token,
       which cannot happen by accident, so serve neither rather than guess. */
    const { data, error } = await sb
      .from("user_prefs")
      .select("user_id, data")
      .eq("data->>" + Feed.PREF_TOKEN, token)
      .limit(2);
    if (error) throw new Error("prefs lookup: " + error.message);
    if (!data || data.length !== 1) return null;
    return { userId: data[0].user_id as string, prefs: (data[0].data || {}) as Record<string, unknown> };
  },

  async readState(userId: string) {
    const { data, error } = await sb
      .from("pnl_state")
      .select("data")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw new Error("state read: " + error.message);
    return (data?.data || {}) as Record<string, unknown>;
  }
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "authorization, content-type",
        "access-control-allow-methods": "GET, HEAD, OPTIONS"
      }
    });
  }

  const r = await Feed.handle({ url: req.url, method: req.method, db });
  return new Response(req.method === "HEAD" ? null : r.body, {
    status: r.status,
    headers: { ...r.headers, "access-control-allow-origin": "*" }
  });
});
