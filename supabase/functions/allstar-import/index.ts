/* ============================================================================
   allstar-import -- what an import WOULD do, for a person to look at.

   Answers one POST:

     /functions/v1/allstar-import   ->  { create, fill, flags, linked, counts }

   WHY THIS EXISTS AT ALL
   The All Star connection token is a bearer credential for an agent's whole
   client book: names, premiums, dates. If a page could read it, an XSS
   anywhere in the hub would hand that book to whoever found the hole. So the
   token is written once by the agent, into a table with no select policy, and
   read from then on only here, on the service role. The browser never sees it
   again -- not even its own.

   WHOSE DATA THIS TOUCHES
   The agent in the JWT, and nobody else. The gateway verifies the token
   (verify_jwt = true in config.toml) and this re-reads it rather than trusting
   the claim: getUser() goes back to the auth server. There is deliberately NO
   user_id argument, on this or any other path. If there were one, any agent
   with an account could ask for another agent's book, and every agency in the
   hub shares this function. The request body is read for nothing at all.

   WHAT IT DOES NOT DO
     - It does not write. Not to pnl_state, not to All Star, not anywhere. It
       returns a plan; applying it is the hub's own save path, under the
       agent's own session and the row policies that already exist.
     - It does not decide anything. Every rule about what may be filled and
       what must be flagged is in allstar-map.js, tested in Node. This file is
       plumbing: fetch, map, hand back.
     - It does not render. Every record it returns is somebody's typing, tagged
       untrusted_user_content by their own server, and is JSON to the page, not
       markup.
   ========================================================================== */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import "../../../allstar-map.js";
import "../../../allstar-fetch.js";

const G = globalThis as any;
const Map_ = G.AllStarMap;
const Fetch_ = G.AllStarFetch;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

/* Service role: it has to read a token out of a table that nothing else may
   read. Every query below is pinned to the user id taken from the JWT. */
const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false }
});

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "POST, OPTIONS"
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

/* The signed-in agent, or null. The bearer token is checked against the auth
   server rather than merely decoded, so a forged or expired one fails here. */
async function agentFrom(req: Request): Promise<string | null> {
  const auth = req.headers.get("authorization") || "";
  const jwt = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  if (!jwt) return null;
  const { data, error } = await admin.auth.getUser(jwt);
  if (error || !data?.user?.id) return null;
  return data.user.id;
}

async function tokenFor(userId: string): Promise<string | null> {
  const { data, error } = await admin
    .from("allstar_tokens")
    .select("token")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("token read: " + error.message);
  const tok = (data?.token || "").trim();
  return tok ? tok : null;
}

async function dealsFor(userId: string): Promise<any[]> {
  const { data, error } = await admin
    .from("pnl_state")
    .select("data")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("state read: " + error.message);
  const deals = (data?.data as any)?.deals;
  return Array.isArray(deals) ? deals : [];
}

/* One POST to their MCP endpoint, with the agent's token. */
function poster(token: string) {
  return async function (body: unknown) {
    const res = await fetch(Fetch_.ENDPOINT, {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
        accept: "application/json, text/event-stream"
      },
      body: JSON.stringify(body)
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error("All Star refused the token. Paste a fresh one from their Connections page.");
    }
    if (!res.ok) throw new Error("All Star answered " + res.status);
    return await res.json();
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "POST only" });

  const userId = await agentFrom(req);
  if (!userId) return json(401, { error: "Sign in again -- this request carried no valid session." });

  try {
    const token = await tokenFor(userId);
    if (!token) {
      return json(409, { error: "No All Star connection saved yet.", connected: false });
    }

    const post = poster(token);
    await Fetch_.hello(post);
    const records = await Fetch_.listAll(post);
    const deals = await dealsFor(userId);

    const plan = Map_.plan({ records: records, deals: deals });

    /* All Star does not return which product was picked, only the comp rate
       that product earns at this agent's level -- and that is on the full
       record, not the list. Fetch it for the records about to become new
       deals, so the hub can name the product from its own comp guide. Only
       for new deals: an existing one keeps whatever the agent put there.

       Capped, and failures are swallowed. A missing rate costs a blank
       product on one deal; refusing the whole import over it would cost the
       deal. */
    const MAX_DETAIL = 25;
    await Promise.all(plan.create.slice(0, MAX_DETAIL).map(async (m: any) => {
      if (!m.allstarId) return;
      try {
        const full = await Fetch_.getOne(post, m.allstarId, 900);
        if (full && full.product_comp_pct != null) m.compPct = full.product_comp_pct;
        if (full && full.advance_type) m.advanceType = full.advance_type;
      } catch (_e) { /* leave compPct unset; the product stays blank */ }
    }));

    return json(200, {
      connected: true,
      counts: { records: records.length, deals: deals.length },
      create: plan.create,
      fill: plan.fill,
      flags: plan.flags,
      linked: plan.linked
    });
  } catch (e) {
    /* Their message is the useful part -- a refused token, a book still
       building -- and none of it is ours to interpret. It is text in a JSON
       field, never markup. */
    return json(502, { error: (e as Error).message || "The import could not be read." });
  }
});
