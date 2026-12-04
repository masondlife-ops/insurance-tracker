/* ============================================================================
   logo-prep.js -- turning a file somebody picked into an agency logo.

   The hub has rendered agency logos from branding.logoUrl since the branded
   fork was replaced, but there has never been a way to put one in. This is
   that half.

   It does NOT upload anywhere. The picked file is drawn onto a canvas at the
   size the page actually shows it, and the result goes into the agency row as
   a data URL. The branding field already exists, the owner can already update
   their own agency row, and <img src="data:..."> behaves exactly like any
   other src -- so nothing else in the system has to change. No storage bucket,
   no bucket policies, no orphaned files to tidy up later, and no public bucket
   bolted onto a database holding SSNs for the sake of a 30px image.

   Going through a canvas also means whatever was picked comes out as a plain
   PNG. That matters: this image is served to everyone in the agency, and an
   SVG can carry script. Rasterising leaves nothing to carry it in.
   ========================================================================== */
(function () {
  "use strict";

  /* Rendered at 30px tall, so 60 covers a retina screen with nothing to spare
     wasted. The width cap stops a very wide banner turning into a big row. */
  var MAX_H = 60;
  var MAX_W = 360;

  /* Before resizing. Generous -- a phone photo of a business card is 4MB --
     but not unbounded, since the browser has to decode it. */
  var MAX_FILE = 6 * 1024 * 1024;

  /* After resizing. A 360x60 PNG lands far under this; anything above means
     something unexpected, and the agency row is read on every page load. */
  var MAX_OUT = 96 * 1024;

  var TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"];

  /* Scaled to fit inside the box, never enlarged: blowing a 20px favicon up to
     60 just makes it blurry. */
  function fit(w, h, maxW, maxH) {
    w = Math.max(0, Number(w) || 0);
    h = Math.max(0, Number(h) || 0);
    maxW = maxW || MAX_W;
    maxH = maxH || MAX_H;
    if (!w || !h) return { w: 0, h: 0 };
    var scale = Math.min(maxW / w, maxH / h, 1);
    return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
  }

  /* Returns null when the file is fine, or a sentence saying what is wrong --
     one a person can act on, not a code. */
  function check(file) {
    if (!file) return "Pick an image file first.";
    var type = String(file.type || "").toLowerCase();
    if (TYPES.indexOf(type) < 0) {
      return "That's not an image the hub can use. PNG, JPEG, WEBP, GIF or SVG.";
    }
    if (Number(file.size) > MAX_FILE) {
      return "That file is " + Math.round(file.size / 1024 / 1024) + "MB. Pick one under 6MB.";
    }
    return null;
  }

  /* Roughly what a data URL costs in the database: base64 is 4 bytes per 3. */
  function bytesOf(dataUrl) {
    var at = String(dataUrl || "").indexOf(",");
    if (at < 0) return 0;
    var b64 = dataUrl.slice(at + 1);
    var pad = (b64.slice(-2).match(/=/g) || []).length;
    return Math.max(0, Math.floor(b64.length * 3 / 4) - pad);
  }

  /* Browser only: needs Image and canvas. Resolves { dataUrl, w, h, bytes }
     or rejects with a sentence fit to show someone. */
  function prepare(file, opts) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      var why = check(file);
      if (why) { reject(new Error(why)); return; }

      var url = URL.createObjectURL(file);
      var img = new Image();

      img.onload = function () {
        URL.revokeObjectURL(url);
        /* An SVG with no intrinsic size decodes as 0x0 in some browsers; fall
           back to the box rather than failing on a perfectly good file. */
        var sw = img.naturalWidth || img.width || MAX_W;
        var sh = img.naturalHeight || img.height || MAX_H;
        var box = fit(sw, sh, opts.maxW || MAX_W, opts.maxH || MAX_H);
        if (!box.w || !box.h) { reject(new Error("That image seems to be empty.")); return; }

        var cv = document.createElement("canvas");
        cv.width = box.w; cv.height = box.h;
        var ctx = cv.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        /* No fill: PNG keeps transparency, so a logo sits on the light and the
           dark theme alike without a white box round it. */
        ctx.drawImage(img, 0, 0, box.w, box.h);

        var dataUrl;
        try { dataUrl = cv.toDataURL("image/png"); }
        catch (e) { reject(new Error("That image couldn't be read. Try saving it as a PNG first.")); return; }

        var bytes = bytesOf(dataUrl);
        if (bytes > MAX_OUT) {
          reject(new Error("That came out larger than expected. Try a simpler image."));
          return;
        }
        resolve({ dataUrl: dataUrl, w: box.w, h: box.h, bytes: bytes });
      };

      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("That file couldn't be opened as an image."));
      };

      img.src = url;
    });
  }

  var api = { prepare: prepare, check: check, fit: fit, bytesOf: bytesOf,
              MAX_H: MAX_H, MAX_W: MAX_W, MAX_FILE: MAX_FILE, MAX_OUT: MAX_OUT, TYPES: TYPES };
  if (typeof globalThis !== "undefined") globalThis.LogoPrep = api;
  if (typeof module === "object" && module && module.exports) module.exports = api;
})();
