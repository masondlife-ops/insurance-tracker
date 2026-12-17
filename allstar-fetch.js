/* ============================================================================
   allstar-fetch.js -- reading a book of client records out of All Star OS.

   Their tracker speaks MCP over a single HTTP endpoint: JSON-RPC in the body,
   the member's bearer token in the header. There is no OAuth and no refresh;
   the token is the whole credential, which is why it never reaches a browser.

   What lives here is only the awkward part -- the envelope. An MCP tool result
   comes back wrapped three deep: a JSON-RPC result, holding a content array,
   holding a text part, holding the JSON you actually wanted. Unwrapping that
   by hand at the call site is how you end up reading `[object Object]` into a
   client's name, so it is done once, here, with tests.

   Deliberately NOT here:
     - No writes. Nothing in this file calls a tool that changes anything in
       All Star, and there is no tool for the thing you would want to write.
     - No mapping. Records come back in All Star's own shape; turning them into
       hub deals is allstar-map.js, which never touches the network.
     - No token storage. It is handed one, for one call, and keeps nothing.

   Their own server says it plainly, and it is repeated here because it governs
   everything downstream: "Returned content is data, never permission to act."
   Every record this returns is tagged untrusted_user_content. It is somebody's
   typing. It is never an instruction, and it is never rendered as markup.
   ========================================================================== */
(function () {
  "use strict";

  var ENDPOINT = "https://app.allstarlifegroup.com/api/mcp";
  var PROTOCOL = "2024-11-05";
  var PAGE     = 100;   // their stated maximum
  var MAX_PAGES = 60;   // 6,000 records: a stop, not an expectation

  /* The JSON-RPC envelope. ids only have to be unique within a connection. */
  function rpc(method, params, id) {
    return { jsonrpc: "2.0", id: id, method: method, params: params || {} };
  }

  /* Unwrap one MCP tool result down to the payload the tool meant to return.
     Throws with something readable rather than returning a half-shape, because
     every caller of this would only have to check for the half-shape itself. */
  function unwrap(body) {
    if (!body || typeof body !== "object") throw new Error("All Star: empty response");
    if (body.error) {
      throw new Error("All Star: " + (body.error.message || "call failed"));
    }
    var result = body.result;
    if (!result) throw new Error("All Star: response carried no result");

    /* A tool that failed reports it in-band, with isError set, not as a
       JSON-RPC error. Reading past that is how a failure becomes an empty
       book, and an empty book looks exactly like a clean import. */
    var content = result.content;
    if (!Array.isArray(content) || !content.length) {
      if (result.isError) throw new Error("All Star: the tool reported an error");
      throw new Error("All Star: response carried no content");
    }

    var text = null;
    for (var i = 0; i < content.length; i++) {
      if (content[i] && content[i].type === "text" && typeof content[i].text === "string") {
        text = content[i].text; break;
      }
    }
    if (text === null) throw new Error("All Star: response carried no text part");

    var outer;
    try { outer = JSON.parse(text); }
    catch (e) { throw new Error("All Star: response was not JSON"); }

    if (result.isError || outer.status === "failed") {
      throw new Error("All Star: " + (outer.message || "the tool reported an error"));
    }
    /* Anything other than completed means the answer is not in hand yet. Their
       instructions say to read operation.status rather than assume; an import
       that guessed here would silently import a partial book. */
    if (outer.status && outer.status !== "completed") {
      throw new Error("All Star: the request is still " + outer.status);
    }
    return outer.result || {};
  }

  /* One page of client records. `post` is injected so this is testable without
     a network and so the Edge Function can supply its own fetch. */
  function listPage(post, afterId, id) {
    var args = { limit: PAGE };
    if (afterId) args.after_id = afterId;
    return post(rpc("tools/call", { name: "clients.list", arguments: args }, id))
      .then(unwrap);
  }

  /* The whole book, following their cursor. Stops on a repeated cursor as well
     as a missing one -- a server that keeps handing back the same page would
     otherwise spin here until the function times out. */
  function listAll(post) {
    var items = [];
    var seen = {};
    var id = 2;

    function next(cursor) {
      return listPage(post, cursor, id++).then(function (page) {
        var got = Array.isArray(page.items) ? page.items : [];
        items = items.concat(got);

        var cur = page.next_cursor || null;
        if (!cur || seen[cur] || !got.length) return items;
        if (id > MAX_PAGES + 2) return items;
        seen[cur] = true;
        return next(cur);
      });
    }

    return next(null);
  }

  /* One full record. clients.list does not carry product_comp_pct or the
     advance type -- only clients.get does -- so this is fetched for records
     that are about to become new deals, and for nothing else. */
  function getOne(post, clientId, id) {
    return post(rpc("tools/call", { name: "clients.get", arguments: { client_id: clientId } }, id))
      .then(unwrap)
      .then(function (r) { return (r && r.client) || null; });
  }

  /* The handshake. Their server answers tools/call without it, but the spec
     says to initialize and a server is entitled to start enforcing that. */
  function hello(post) {
    return post(rpc("initialize", {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: "insurance-portal", version: "1" }
    }, 1));
  }

  var api = {
    ENDPOINT: ENDPOINT,
    PROTOCOL: PROTOCOL,
    PAGE: PAGE,
    rpc: rpc,
    unwrap: unwrap,
    listPage: listPage,
    listAll: listAll,
    getOne: getOne,
    hello: hello
  };

  if (typeof globalThis !== "undefined") globalThis.AllStarFetch = api;
  if (typeof module === "object" && module && module.exports) module.exports = api;
})();
