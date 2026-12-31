// bearblog.js
// Shared library for the Bear Blog actions in Drafts.
// Location: iCloud Drive/Drafts/Library/Scripts/bearblog.js
// Actions load it with: require("bearblog.js");
//
// A note contains only a title (first line) and body. Metadata
// (tags, language, description, slug, discovery feed) lives in the
// shared state file and is edited with the Properties action.

var BearBlog = (function () {
  const VERSION = "1.1.0";
  const CRED_ID = "bearblog";
  // Bear requires a User-Agent and blocks the default ones of common tools.
  const USER_AGENT = "BearBlog-Drafts/" + VERSION;
  const STATE_DIR = "BearBlog";
  const STATE_PATH = "/BearBlog/state.json";
  const BASE_TAG = "bb";
  const STATUS_TAGS = [
    "bb-published", "bb-draft", "bb-scheduled", "bb-page", "bb-post",
    "bb-modified", "bb-conflict", "bb-removed", "bb-import"
  ];
  // Tags used by the earlier Italian version: removed whenever tags are updated.
  const LEGACY_TAGS = [
    "bb-pubblicato", "bb-bozza", "bb-programmato", "bb-pagina",
    "bb-modificato", "bb-conflitto", "bb-rimosso"
  ];

  // ---------- Credentials ----------

  // Drafts syncs credentials between devices. Never call forget() and
  // authorize() on this credential in the same run: the deletion reaches
  // the sync together with the new values and the credential disappears
  // from Settings > Credentials (it still works, but cannot be seen there).

  function makeCredential() {
    const c = Credential.create(CRED_ID,
      "Bear Blog: the bearblog.dev address of your blog (name.bearblog.dev, not a custom domain) " +
      "and the API key from Settings > API in the dashboard.");
    c.addTextField("subdomain", "Blog");
    c.addPasswordField("apiKey", "API key");
    return c;
  }

  // Returns the stored credential, asking for it only if Drafts has none.
  // Returns null if the user cancels.
  function credential() {
    const c = makeCredential();
    if (!c.authorize()) return null;
    return c;
  }

  // Removes the stored blog address and API key from Drafts, on every
  // device that syncs with it. Used by Configure only when they fail the
  // connection test; users remove them from Drafts Settings > Credentials.
  function forgetCredential() {
    makeCredential().forget();
  }

  // ---------- HTTP client ----------

  function header(resp, name) {
    const h = resp.headers || {};
    const n = name.toLowerCase();
    for (const k in h) {
      if (k.toLowerCase() === n) return h[k];
    }
    return null;
  }

  // Accepts "name", "name.bearblog.dev" or "https://name.bearblog.dev/".
  function normalizeSubdomain(v) {
    return String(v || "").trim().toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "")
      .replace(/\.bearblog\.dev$/, "");
  }

  function Client(cred) {
    const sub = normalizeSubdomain(cred.getValue("subdomain"));
    if (!sub) throw new Error("subdomain missing: run Bear: Configure");
    // The API works only with the bearblog.dev address, even when the blog
    // has a custom domain.
    if (sub.indexOf(".") >= 0) {
      const e = new Error("\"" + sub + "\" looks like a custom domain. The API needs the " +
        "bearblog.dev address (name.bearblog.dev), shown in the Bear dashboard.");
      e.customDomain = true;
      throw e;
    }
    this.base = "https://bearblog.dev/" + sub + "/api/v1/";
    this.key = cred.getValue("apiKey").trim();
    this.http = HTTP.create();
    this.requests = 0;
  }

  Client.prototype.call = function (method, path, body) {
    const req = {
      url: this.base + path,
      method: method,
      headers: { "Authorization": "Bearer " + this.key, "User-Agent": USER_AGENT }
    };
    if (body !== undefined) {
      req.data = body;
      req.encoding = "json";
    }
    this.requests++;
    const r = this.http.request(req);

    if (r.statusCode === 429) {
      const e = new Error("Rate limit reached");
      e.rateLimited = true;
      e.retryAfter = header(r, "Retry-After");
      throw e;
    }
    if (!r.success) {
      let msg = "HTTP " + r.statusCode;
      try {
        const j = JSON.parse(r.responseText);
        if (j && j.error) msg += ": " + j.error;
      } catch (x) { /* body is not JSON */ }
      if (r.error) msg += " (" + r.error + ")";
      const e = new Error(msg);
      e.status = r.statusCode;
      throw e;
    }
    if (!r.responseText) return null;
    return JSON.parse(r.responseText);
  };

  function nextPage(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === "number") return v;
    const m = String(v).match(/page=(\d+)/);
    const n = parseInt(m ? m[1] : String(v), 10);
    return isNaN(n) ? null : n;
  }

  // Full list (posts and pages, drafts included), without content.
  Client.prototype.listAll = function () {
    let page = 1;
    let all = [];
    while (page) {
      const res = this.call("GET", "post/?page=" + page);
      all = all.concat((res && res.posts) || []);
      page = nextPage(res ? res.next_page : null);
    }
    return all;
  };

  Client.prototype.getPost = function (uid) {
    return this.call("GET", "post/" + encodeURIComponent(uid) + "/");
  };

  Client.prototype.createPost = function (fields) {
    return this.call("POST", "post/", fields);
  };

  Client.prototype.updatePost = function (uid, fields) {
    return this.call("PATCH", "post/" + encodeURIComponent(uid) + "/", fields);
  };

  Client.prototype.getBlog = function () {
    return this.call("GET", "blog/");
  };

  Client.prototype.updateBlog = function (fields) {
    return this.call("PATCH", "blog/", fields);
  };

  // Files uploaded to the blog, newest first. type: image, video, audio,
  // document, font, or empty for all. 100 files a page.
  Client.prototype.listMedia = function (type, maxPages) {
    const max = maxPages || MEDIA_MAX_PAGES;
    let out = [];
    let page = 1;
    while (page && page <= max) {
      const res = this.call("GET", "media/?page=" + page + (type ? "&type=" + type : ""));
      out = out.concat((res && res.media) || []);
      page = nextPage(res ? res.next_page : null);
    }
    return out;
  };

  // ---------- Media: picker, local files, upload ----------
  //
  // Drafts scripts cannot read binary files or send multipart/form-data,
  // which the upload endpoint needs. On the Mac the upload is done by curl,
  // started from AppleScript; the API key reaches curl through its standard
  // input, never through a file or the command line. iPhone and iPad can
  // browse and insert files already on Bear, not upload.

  const MEDIA_MAX_PAGES = 5;
  const IMAGE_BOOKMARK = "BearBlog-Images";
  const IMAGE_EXT = /\.(jpe?g|png|gif|webp|svg|heic|avif)$/i;
  let pickerRuns = 0;

  function canUpload() {
    return typeof AppleScript !== "undefined";
  }

  function htmlEscape(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  // Grid of thumbnails in an HTML preview.
  // opts: title, mode ("insert": alt text, Insert and Copy buttons;
  //       "select": a single Use button), upload (show Upload button),
  //       selectId (preselected file), current (URL in use, marked).
  // Returns { action, url, name, id, alt }, or null if cancelled.
  // action: insert, copy, use, upload, none (remove the current value).
  function pickMedia(images, opts) {
    opts = opts || {};
    const key = "bbmedia" + (++pickerRuns);
    const data = JSON.stringify(images.map(function (m) {
      return { id: m.id, url: m.url, name: m.name, created: m.created_at || "" };
    })).replace(/</g, "\\u003c");
    const cfg = JSON.stringify({
      key: key, mode: opts.mode || "insert", selectId: opts.selectId || null,
      current: opts.current || null
    }).replace(/</g, "\\u003c");
    const insert = (opts.mode || "insert") === "insert";

    const page = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlEscape(opts.title || "Bear: Image")}</title>
<style>
:root { color-scheme: light dark; --bg:#fff; --fg:#222; --muted:#777; --line:#ddd; --sel:#0a7cff; }
@media (prefers-color-scheme: dark) { :root { --bg:#1e1e1e; --fg:#eee; --muted:#999; --line:#444; } }
* { box-sizing: border-box; }
body { margin:0; font:15px -apple-system, system-ui, sans-serif; background:var(--bg); color:var(--fg); }
header { position:sticky; top:0; z-index:1; background:var(--bg); padding:12px; border-bottom:1px solid var(--line); display:grid; gap:8px; }
input { width:100%; padding:8px 10px; font:inherit; border:1px solid var(--line); border-radius:8px; background:var(--bg); color:var(--fg); }
.row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.row input { flex:1; min-width:160px; }
button { padding:8px 14px; font:inherit; border-radius:8px; border:1px solid var(--line); background:var(--bg); color:var(--fg); cursor:pointer; }
button.primary { background:var(--sel); border-color:var(--sel); color:#fff; }
button:disabled { opacity:.4; cursor:default; }
#count { color:var(--muted); font-size:13px; }
#empty { padding:24px 12px; color:var(--muted); }
main { display:grid; grid-template-columns:repeat(auto-fill, minmax(140px, 1fr)); gap:10px; padding:12px; }
figure { margin:0; border:2px solid transparent; border-radius:10px; padding:4px; cursor:pointer; position:relative; }
figure.sel { border-color:var(--sel); }
figure.cur::after { content:"in use"; position:absolute; top:8px; left:8px; font-size:11px; padding:2px 6px; border-radius:6px; background:var(--sel); color:#fff; }
figure img { width:100%; aspect-ratio:1; object-fit:cover; border-radius:6px; background:var(--line); display:block; }
figcaption { font-size:12px; color:var(--muted); margin-top:4px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
</style></head>
<body>
<header>
  <input id="q" type="search" placeholder="Filter by name">
  <div class="row">
    ${insert ? '<input id="alt" placeholder="Description (alt text)">' : ""}
    ${opts.upload ? '<button id="upload">Upload…</button>' : ""}
    ${!insert && opts.current ? '<button id="none">No image</button>' : ""}
    ${insert ? '<button id="copy" disabled>Copy</button>' : ""}
    <button id="ok" class="primary" disabled>${insert ? "Insert" : "Use"}</button>
  </div>
  <div id="count"></div>
</header>
<div id="empty" hidden></div>
<main id="grid"></main>
<script>
const images = ${data};
const cfg = ${cfg};
let selected = images.filter(function (m) { return m.id === cfg.selectId; })[0] || null;
const $ = function (id) { return document.getElementById(id); };
const grid = $("grid"), q = $("q"), alt = $("alt"), count = $("count"), ok = $("ok"), copy = $("copy");

function done(action) {
  if (action !== "upload" && action !== "none" && !selected) return;
  const m = selected || {};
  Drafts.send(cfg.key, { action: action, url: m.url || "", name: m.name || "",
    id: m.id || "", alt: alt ? alt.value : "" });
  Drafts.continue();
}

function render() {
  const f = q.value.trim().toLowerCase();
  grid.textContent = "";
  let shown = 0;
  images.forEach(function (m) {
    if (f && m.name.toLowerCase().indexOf(f) < 0) return;
    shown++;
    const fig = document.createElement("figure");
    fig.className = (selected && selected.id === m.id ? "sel " : "") + (cfg.current === m.url ? "cur" : "");
    const img = document.createElement("img");
    img.loading = "lazy";
    img.src = m.url;
    img.alt = m.name;
    const cap = document.createElement("figcaption");
    cap.textContent = m.name + " \\u00b7 " + m.created.slice(0, 10);
    fig.appendChild(img);
    fig.appendChild(cap);
    fig.onclick = function () { selected = m; render(); if (alt) alt.focus(); };
    fig.ondblclick = function () { selected = m; done(cfg.mode === "insert" ? "insert" : "use"); };
    grid.appendChild(fig);
  });
  const empty = $("empty");
  empty.hidden = images.length > 0;
  empty.textContent = "No images on the blog yet.";
  count.textContent = shown + " of " + images.length + " images" +
    (selected ? " \\u00b7 selected: " + selected.name : "");
  ok.disabled = !selected;
  if (copy) copy.disabled = !selected;
}

q.oninput = render;
ok.onclick = function () { done(cfg.mode === "insert" ? "insert" : "use"); };
if (copy) copy.onclick = function () { done("copy"); };
if ($("upload")) $("upload").onclick = function () { done("upload"); };
if ($("none")) $("none").onclick = function () { done("none"); };
if (alt) alt.onkeydown = function (e) { if (e.key === "Enter") done("insert"); };
render();
if (selected) { const s = document.querySelector("figure.sel"); if (s) s.scrollIntoView({ block: "center" }); }
</script>
</body></html>`;

    const preview = HTMLPreview.create();
    if (!preview.show(page)) return null;
    return (context.previewValues && context.previewValues[key]) || null;
  }

  // Markdown for an image; the description cannot break the syntax.
  function imageMarkdown(alt, url) {
    const a = String(alt || "").replace(/\s+/g, " ").trim().replace(/([\[\]])/g, "\\$1");
    return "![" + a + "](" + url + ")";
  }

  // Asks for an image in the folder chosen with the "BearBlog-Images"
  // bookmark (Drafts asks for the folder the first time).
  // Returns { path, name, raw } or null.
  function chooseLocalImage() {
    const bm = Bookmark.findOrCreate(IMAGE_BOOKMARK);
    const fm = bm ? FileManager.createForBookmark(bm) : null;
    const all = fm ? (fm.listContents("/") || []) : [];

    // Folder on disk: basePath when Drafts gives it, otherwise taken from
    // the full paths returned by listContents.
    let folder = fm ? String(fm.basePath || "").replace(/\/$/, "") : "";
    if (!folder && all.length && all[0].charAt(0) === "/" && all[0].split("/").length > 3) {
      folder = all[0].replace(/\/+$/, "").replace(/\/[^\/]+$/, "");
    }
    const names = all
      .map(function (p) { return p.replace(/\/+$/, "").split("/").pop(); })
      .filter(function (n) { return IMAGE_EXT.test(n); })
      .sort(function (a, b) { return a.localeCompare(b); });

    if (!folder || !names.length) {
      alert("No images found in the folder of the \"" + IMAGE_BOOKMARK + "\" bookmark" +
        (folder ? " (" + folder + ")" : "") + ".\n\nPut the images to upload there, or choose " +
        "another folder in Drafts Settings > Bookmarks.");
      return null;
    }

    const p = Prompt.create();
    p.title = "Upload to Bear";
    p.message = "From " + folder + "\n\nImages are resized to 1200 pixels wide and " +
      "converted to WebP, except GIF and SVG. Up to 10 MB, 100 uploads a day.";
    p.addSelect("file", "Image", names, [names[0]], false);
    p.addSwitch("raw", "Keep original size and format", false);
    p.addButton("Upload");
    if (!p.show()) return null;
    const name = p.fieldValues["file"][0];
    return { path: folder + "/" + name, name: name, raw: !!p.fieldValues["raw"] };
  }

  const UPLOAD_SCRIPT = `use AppleScript version "2.4"
use framework "Foundation"
use scripting additions

on upload(theURL, theKey, thePath, isRaw, theUA)
	set args to {"-sS", "-m", "40", "-w", linefeed & "%{http_code}", "-H", "@-", "-A", theUA, "-F", "file=@\\"" & thePath & "\\""}
	if isRaw is "true" then set args to args & {"-F", "raw=true"}
	set args to args & {theURL}
	set task to current application's NSTask's new()
	task's setLaunchPath:"/usr/bin/curl"
	task's setArguments:args
	set inPipe to current application's NSPipe's pipe()
	set outPipe to current application's NSPipe's pipe()
	task's setStandardInput:inPipe
	task's setStandardOutput:outPipe
	task's setStandardError:outPipe
	task's |launch|()
	set hdr to current application's NSString's stringWithString:("Authorization: Bearer " & theKey & linefeed)
	set w to inPipe's fileHandleForWriting()
	w's writeData:(hdr's dataUsingEncoding:(current application's NSUTF8StringEncoding))
	w's closeFile()
	set outData to (outPipe's fileHandleForReading())'s readDataToEndOfFile()
	task's waitUntilExit()
	set outStr to current application's NSString's alloc()'s initWithData:outData encoding:(current application's NSUTF8StringEncoding)
	return (outStr as text)
end upload`;

  // Uploads a local file (Mac only). Returns the media object from Bear:
  // use its url, Bear may rename the file. Throws an Error with .status.
  Client.prototype.uploadMedia = function (path, raw) {
    if (!canUpload()) throw new Error("uploading works only on the Mac");
    const runner = AppleScript.create(UPLOAD_SCRIPT);
    this.requests++;
    if (!runner.execute("upload", [this.base + "media/", this.key, path, raw ? "true" : "false", USER_AGENT])) {
      throw new Error("AppleScript: " + runner.lastError);
    }
    const out = String(runner.lastResult || "");
    const cut = out.lastIndexOf("\n");
    const status = parseInt(out.slice(cut + 1), 10) || 0;
    const body = cut >= 0 ? out.slice(0, cut) : out;
    let json = null;
    try { json = JSON.parse(body); } catch (x) { /* not JSON */ }

    if (status >= 200 && status < 300 && json && json.url) return json;

    let msg = status ? "HTTP " + status : "upload failed";
    if (json && json.error) msg += ": " + json.error;
    else if (!status && body) msg += ": " + body.trim().slice(0, 200);
    if (status === 403) msg += "\nThe blog is not upgraded, or the API key has read-only access.";
    if (status === 413) msg += "\nThe file is larger than 10 MB.";
    if (status === 429) msg += "\nRate limit: 60 requests a minute, 100 uploads a day.";
    if (status === 502) msg += "\nBear could not store the file, try again.";
    const e = new Error(msg);
    e.status = status;
    if (status === 429) e.rateLimited = true;
    throw e;
  };

  // Full flow: grid, optional upload from the Mac, back to the grid with the
  // new file selected. Returns the picker's choice, or null if cancelled.
  function chooseImage(client, opts) {
    opts = Object.assign({}, opts);
    while (true) {
      const images = client.listMedia("image");
      const choice = pickMedia(images, Object.assign({}, opts, { upload: canUpload() }));
      if (!choice || choice.action !== "upload") return choice;
      const file = chooseLocalImage();
      if (!file) continue;
      try {
        const media = client.uploadMedia(file.path, file.raw);
        app.displaySuccessMessage("Uploaded: " + media.name);
        opts.selectId = media.id;
      } catch (e) {
        if (e.rateLimited) throw e;
        alert("Upload of " + file.name + " failed.\n\n" + e.message);
      }
    }
  }

  // ---------- State (iCloud Drive/Drafts/BearBlog/state.json) ----------
  //
  // posts:  post uid -> { draft, remoteModified, hash, bodyHash, meta, metaDirty,
  //                       slug, url, publish, isPage, publishedDate, scheduled }
  // drafts: note uuid -> meta, for notes not yet on Bear

  function loadState() {
    const fm = FileManager.createCloud();
    let s = fm.readJSON(STATE_PATH);
    if (!s || !s.posts) s = { version: 2, posts: {} };
    if (!s.drafts) s.drafts = {};
    return s;
  }

  function saveState(s) {
    const fm = FileManager.createCloud();
    fm.createDirectory(STATE_DIR, "/", true);
    s.version = 2;
    s.savedAt = new Date().toISOString();
    if (!fm.writeJSON(STATE_PATH, s)) {
      throw new Error("Could not save state to " + STATE_PATH);
    }
  }

  function uidForDraft(state, d) {
    for (const uid in state.posts) {
      if (state.posts[uid].draft === d.uuid) return uid;
    }
    return null;
  }

  // ---------- Fingerprints (cyrb53) ----------

  function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
  }

  // Title and body only: tells a content change apart from a status change.
  function textHash(title, body) {
    return hash((title || "").trim() + "\n" + (body || "").trim());
  }

  // ---------- Note ----------

  function composeNote(title, body) {
    return "# " + (title || "Untitled") + "\n\n" +
      (body || "").replace(/\s+$/, "") + "\n";
  }

  function buildContent(post) {
    return composeNote(post.title, post.content);
  }

  // Title from the first line, body from the rest. If it finds the old
  // <!-- bear ... --> block at the end, it strips it and returns its values.
  function parseNote(text) {
    let rest = text.replace(/^\s+/, "");
    const nl = rest.indexOf("\n");
    const first = nl < 0 ? rest : rest.slice(0, nl);
    rest = nl < 0 ? "" : rest.slice(nl + 1);
    const title = first.replace(/^#+\s*/, "").trim();

    const meta = {};
    let hadMeta = false;
    const m = rest.match(/<!--\s*bear\s*\n([\s\S]*?)-->\s*$/);
    if (m) {
      hadMeta = true;
      rest = rest.slice(0, m.index);
      m[1].split("\n").forEach(function (line) {
        const i = line.indexOf(":");
        if (i < 0) return;
        const k = line.slice(0, i).trim();
        if (k) meta[k] = line.slice(i + 1).trim();
      });
    }
    return {
      title: title,
      body: rest.replace(/^\s+/, "").replace(/\s+$/, ""),
      meta: meta,
      hadMeta: hadMeta
    };
  }

  // ---------- Metadata ----------

  function tagList(t) {
    if (!t) return [];
    if (Array.isArray(t)) return t.map(function (x) { return String(x).trim(); }).filter(Boolean);
    return String(t).split(",").map(function (x) { return x.trim(); }).filter(Boolean);
  }

  function emptyMeta() {
    return { tags: [], lang: "", meta_description: "", slug: "", discoverable: false };
  }

  // meta_image (the preview image shown when the post is shared) is kept
  // only when set, so metadata saved by earlier versions compares equal.
  function metaFrom(post) {
    const m = {
      tags: tagList(post.tags),
      lang: post.lang || "",
      meta_description: post.meta_description || "",
      slug: post.slug || "",
      discoverable: !!post.discoverable
    };
    if (post.meta_image) m.meta_image = post.meta_image;
    return m;
  }

  function metaFromLegacy(m) {
    return {
      tags: tagList(m.tags),
      lang: m.lang || "",
      meta_description: m.meta_description || "",
      slug: m.slug || "",
      discoverable: m.discoverable === "true"
    };
  }

  function sameMeta(a, b) {
    return JSON.stringify(a || null) === JSON.stringify(b || null);
  }

  function getMeta(state, d) {
    const uid = uidForDraft(state, d);
    if (uid) return state.posts[uid].meta || null;
    return state.drafts[d.uuid] || null;
  }

  // Returns true if the metadata changed.
  function setMeta(state, d, meta) {
    const uid = uidForDraft(state, d);
    if (uid) {
      const entry = state.posts[uid];
      const changed = !sameMeta(entry.meta, meta);
      entry.meta = meta;
      if (changed) entry.metaDirty = true;
      return changed;
    }
    const changed = !sameMeta(state.drafts[d.uuid], meta);
    state.drafts[d.uuid] = meta;
    return changed;
  }

  // Every tag used in the blog and in notes, sorted.
  function knownTags(state) {
    const set = {};
    function add(meta) {
      if (meta && meta.tags) meta.tags.forEach(function (t) { set[t] = true; });
    }
    for (const uid in state.posts) add(state.posts[uid].meta);
    for (const id in state.drafts) add(state.drafts[id]);
    return Object.keys(set).sort(function (a, b) { return a.localeCompare(b); });
  }

  // Removes the old metadata block from a note and keeps its values.
  function migrateNote(state, d) {
    const parsed = parseNote(d.content);
    if (!parsed.hadMeta || !parsed.title) return false;
    const uid = uidForDraft(state, d);
    const entry = uid ? state.posts[uid] : null;
    const unchanged = entry && hash(d.content) === entry.hash;

    if (entry) {
      if (!entry.meta) entry.meta = metaFromLegacy(parsed.meta);
    } else if (!state.drafts[d.uuid]) {
      state.drafts[d.uuid] = metaFromLegacy(parsed.meta);
    }
    d.content = composeNote(parsed.title, parsed.body);
    d.update();
    if (unchanged) entry.hash = hash(d.content);
    return true;
  }

  // Fields to send: body always, metadata when known. Never type or status.
  function noteFields(note, meta) {
    const fields = { title: note.title, content: note.body };
    if (meta) {
      fields.tags = meta.tags || [];
      fields.lang = meta.lang || "";
      fields.meta_description = meta.meta_description || "";
      fields.discoverable = !!meta.discoverable;
      if (meta.slug) fields.slug = meta.slug;
      // Sent only when known, so an image set in the dashboard is not
      // cleared by metadata saved before it existed.
      if ("meta_image" in meta) fields.meta_image = meta.meta_image || "";
    }
    return fields;
  }

  // ---------- Publishing status and tags ----------

  function isPublished(p, fallback) {
    const keys = ["publish", "published", "is_published"];
    for (let i = 0; i < keys.length; i++) {
      const v = p[keys[i]];
      if (v !== undefined && v !== null) return v === true || v === "true";
    }
    if (typeof p.status === "string") return p.status !== "draft";
    return !!fallback;
  }

  function isScheduled(p) {
    return isPublished(p, false) && !!p.published_date && new Date(p.published_date) > new Date();
  }

  function statusTags(p) {
    const tags = [];
    if (!isPublished(p, false)) tags.push("bb-draft");
    else if (isScheduled(p)) tags.push("bb-scheduled");
    else tags.push("bb-published");
    tags.push(p.is_page ? "bb-page" : "bb-post");
    return tags;
  }

  function applyTags(d, tags) {
    const wasConflict = d.tags.indexOf("bb-conflict") >= 0 || d.tags.indexOf("bb-conflitto") >= 0;
    STATUS_TAGS.concat(LEGACY_TAGS).forEach(function (t) {
      if (tags.indexOf(t) < 0) d.removeTag(t);
    });
    tags.concat([BASE_TAG]).forEach(function (t) { d.addTag(t); });
    const isConflict = tags.indexOf("bb-conflict") >= 0;
    if (isConflict) d.isFlagged = true;
    else if (wasConflict) d.isFlagged = false;
  }

  function updateStatus(entry, p) {
    entry.publish = isPublished(p, false);
    entry.isPage = !!p.is_page;
    entry.publishedDate = p.published_date || null;
    entry.scheduled = isScheduled(p);
    if (p.slug) entry.slug = p.slug;
    if (p.url) entry.url = p.url;
  }

  // Readable status, for the Properties dialog.
  function describe(entry) {
    if (!entry) return "Not on Bear yet: use Publish to send it.";
    const fmt = function (d) {
      return new Date(d).toLocaleDateString(undefined,
        { day: "numeric", month: "long", year: "numeric" });
    };
    let s;
    if (!entry.publish) s = "Draft";
    else if (entry.publishedDate && new Date(entry.publishedDate) > new Date())
      s = "Scheduled for " + fmt(entry.publishedDate);
    else s = entry.publishedDate ? "Published on " + fmt(entry.publishedDate) : "Published";
    if (entry.isPage) s += " (page)";
    if (entry.url) s += "\n" + entry.url;
    return s;
  }

  // ---------- Reconciliation ----------

  function entryFor(post, d) {
    const e = {
      draft: d.uuid,
      remoteModified: post.last_modified,
      hash: hash(d.content),
      bodyHash: textHash(post.title, post.content),
      meta: metaFrom(post),
      metaDirty: false
    };
    updateStatus(e, post);
    return e;
  }

  // After a save: clean note, tags, state updated from the response.
  function afterSave(state, d, note, saved) {
    d.content = composeNote(note.title, note.body);
    applyTags(d, statusTags(saved));
    d.update();
    state.posts[saved.uid] = entryFor(saved, d);
    delete state.drafts[d.uuid];
  }

  // Sends body and metadata of a linked note. Type and status stay as on Bear.
  function pushNote(client, state, uid, d) {
    const note = parseNote(d.content);
    if (!note.title) throw new Error("missing title on the first line");
    let saved = client.updatePost(uid, noteFields(note, state.posts[uid].meta));
    if (!saved || !saved.last_modified) saved = client.getPost(uid);
    afterSave(state, d, note, saved);
    return saved;
  }

  // Sends only the properties that differ from the post on Bear: never the
  // title or the text, so unsent edits to the note stay private.
  // confirmOverwrite(names) is called when the post changed on Bear since the
  // last sync; returning false cancels. Returns the names of the sent fields
  // (empty if Bear already matches), or null if cancelled.
  function pushMeta(client, state, uid, d, confirmOverwrite) {
    const entry = state.posts[uid];
    const meta = entry.meta || emptyMeta();
    const remote = client.getPost(uid);
    const remoteMeta = metaFrom(remote);

    const fields = {};
    const tags = tagList(meta.tags);
    if (tags.join("\n") !== remoteMeta.tags.join("\n")) fields.tags = tags;
    if ((meta.lang || "") !== remoteMeta.lang) fields.lang = meta.lang || "";
    if ((meta.meta_description || "") !== remoteMeta.meta_description) {
      fields.meta_description = meta.meta_description || "";
    }
    if (meta.slug && meta.slug !== remoteMeta.slug) fields.slug = meta.slug;
    if (!!meta.discoverable !== remoteMeta.discoverable) fields.discoverable = !!meta.discoverable;
    if ("meta_image" in meta && (meta.meta_image || "") !== (remoteMeta.meta_image || "")) {
      fields.meta_image = meta.meta_image || "";
    }

    const names = Object.keys(fields);
    if (!names.length) {
      entry.metaDirty = false;
      return names;
    }
    const remoteChanged = remote.last_modified !== entry.remoteModified;
    if (remoteChanged && confirmOverwrite && !confirmOverwrite(names)) return null;

    let saved = client.updatePost(uid, fields);
    if (!saved || !saved.last_modified) saved = client.getPost(uid);

    entry.meta = metaFrom(saved);
    entry.metaDirty = false;
    updateStatus(entry, saved);
    // A change made by us: Sync has nothing new to fetch. If the post had
    // already changed on Bear, keep the old date so Sync still picks it up.
    if (!remoteChanged) entry.remoteModified = saved.last_modified;

    // Local edits to the text are still pending: keep them marked.
    const textChanged = hash(d.content) !== entry.hash;
    applyTags(d, statusTags(saved).concat(textChanged ? ["bb-modified"] : []));
    d.update();
    return names;
  }

  function writeFromRemote(state, d, full) {
    d.content = buildContent(full);
    applyTags(d, statusTags(full));
    d.update();
    state.posts[full.uid] = entryFor(full, d);
  }

  // A scheduled post goes live without any save, and Bear does not rebuild
  // the home page. If the date has passed since the last sync, a harmless
  // save (same title) forces it to refresh.
  function touchIfDue(client, entry, p) {
    if (!entry.scheduled || isScheduled(p)) return false;
    const saved = client.updatePost(p.uid, { title: p.title });
    if (saved && saved.last_modified) entry.remoteModified = saved.last_modified;
    entry.scheduled = false;
    return true;
  }

  // Aligns note and post p in both directions. If isFull is true, p already
  // includes the content and no extra read is needed.
  // Results: created, unchanged, sent, updated, conflicts.
  function reconcile(client, state, p, isFull) {
    let entry = state.posts[p.uid];
    let d = entry ? Draft.find(entry.draft) : null;
    if (d && d.isTrashed) d = null;
    if (d) {
      migrateNote(state, d);
      entry = state.posts[p.uid];
    }

    const remoteChanged = !entry || entry.remoteModified !== p.last_modified;
    const localChanged = d ? (hash(d.content) !== entry.hash || !!entry.metaDirty) : false;
    let full = isFull ? p : null;
    function getFull() {
      if (!full) full = client.getPost(p.uid);
      return full;
    }

    if (!d) {
      d = Draft.create();
      writeFromRemote(state, d, getFull());
      return "created";
    }

    if (!remoteChanged && !localChanged) {
      touchIfDue(client, entry, p);
      updateStatus(entry, p);
      applyTags(d, statusTags(p));
      d.update();
      return "unchanged";
    }

    if (!remoteChanged) {
      pushNote(client, state, p.uid, d);
      return "sent";
    }

    getFull();

    if (!localChanged) {
      writeFromRemote(state, d, full);
      return "updated";
    }

    // Changed on both sides. If the body on Bear is the same as before,
    // only the status changed: send the note, keep Bear's status.
    if (entry.bodyHash && textHash(full.title, full.content) === entry.bodyHash) {
      pushNote(client, state, p.uid, d);
      return "sent";
    }

    applyTags(d, statusTags(full).concat(["bb-conflict"]));
    d.update();
    return "conflicts";
  }

  // ---------- Site parts: home page, navigation, theme CSS ----------
  //
  // Each part lives in its own note: the first line is a label and is never
  // sent, everything below is the value on Bear. state.site[field] keeps the
  // note uuid and the fingerprints of the note and of the value on Bear.

  const SITE_PARTS = [
    { label: "Home page", field: "content", title: "Bear: home page" },
    { label: "Navigation", field: "nav", title: "Bear: navigation" },
    { label: "Theme CSS", field: "custom_styles", title: "Bear: theme CSS" }
  ];

  function siteNormalize(v) {
    return String(v || "").replace(/\r\n/g, "\n").replace(/\s+$/, "");
  }

  function siteBody(text) {
    const nl = text.indexOf("\n");
    return siteNormalize(nl < 0 ? "" : text.slice(nl + 1).replace(/^\n+/, ""));
  }

  function siteWrite(d, part, value) {
    d.content = "# " + part.title + "\n\n" + siteNormalize(value) + "\n";
    d.removeTag("bb-conflict");
    d.addTag("bb");
    d.addTag("bb-site");
    if (d.isFlagged) d.isFlagged = false;
    d.update();
  }

  function sitePartForDraft(state, d) {
    if (!d || !state.site) return null;
    return SITE_PARTS.filter(function (p) {
      const e = state.site[p.field];
      return e && e.draft === d.uuid;
    })[0] || null;
  }

  // Current situation of a part, or null if it has no note yet.
  function siteCheck(state, part, blog) {
    if (!state.site) state.site = {};
    const entry = state.site[part.field];
    let d = entry ? Draft.find(entry.draft) : null;
    if (d && d.isTrashed) d = null;
    if (!d) return null;
    const remote = siteNormalize(blog[part.field]);
    return {
      part: part, d: d, entry: entry, remote: remote,
      localChanged: hash(d.content) !== entry.hash,
      remoteChanged: hash(remote) !== entry.remoteHash
    };
  }

  // Downloads a part into a new note.
  function siteCreate(state, part, blog) {
    if (!state.site) state.site = {};
    const remote = siteNormalize(blog[part.field]);
    const d = Draft.create();
    siteWrite(d, part, remote);
    state.site[part.field] = { draft: d.uuid, hash: hash(d.content), remoteHash: hash(remote) };
    return d;
  }

  function sitePull(info) {
    siteWrite(info.d, info.part, info.remote);
    info.entry.hash = hash(info.d.content);
    info.entry.remoteHash = hash(info.remote);
  }

  function sitePush(client, info) {
    const value = siteBody(info.d.content);
    const fields = {};
    fields[info.part.field] = value;
    const saved = client.updateBlog(fields);
    const remote = siteNormalize(saved && saved[info.part.field] !== undefined ? saved[info.part.field] : value);
    if (info.d.tags.indexOf("bb-conflict") >= 0) {
      info.d.removeTag("bb-conflict");
      info.d.isFlagged = false;
      info.d.update();
    }
    info.entry.hash = hash(info.d.content);
    info.entry.remoteHash = hash(remote);
  }

  // Automatic alignment, as for posts: sends local changes, takes changes
  // made on Bear, marks a conflict when both changed.
  // Results: missing, unchanged, sent, updated, conflicts.
  function syncSitePart(client, state, part, blog) {
    const info = siteCheck(state, part, blog);
    if (!info) return "missing";
    if (!info.localChanged && !info.remoteChanged) return "unchanged";
    if (!info.localChanged) { sitePull(info); return "updated"; }
    if (!info.remoteChanged) { sitePush(client, info); return "sent"; }
    info.d.addTag("bb-conflict");
    info.d.isFlagged = true;
    info.d.update();
    return "conflicts";
  }

  return {
    VERSION: VERSION,
    credential: credential,
    forgetCredential: forgetCredential,
    normalizeSubdomain: normalizeSubdomain,
    Client: Client,
    loadState: loadState,
    saveState: saveState,
    uidForDraft: uidForDraft,
    hash: hash,
    textHash: textHash,
    composeNote: composeNote,
    parseNote: parseNote,
    tagList: tagList,
    emptyMeta: emptyMeta,
    getMeta: getMeta,
    setMeta: setMeta,
    knownTags: knownTags,
    migrateNote: migrateNote,
    noteFields: noteFields,
    isPublished: isPublished,
    statusTags: statusTags,
    applyTags: applyTags,
    describe: describe,
    afterSave: afterSave,
    pushNote: pushNote,
    pushMeta: pushMeta,
    reconcile: reconcile,
    SITE_PARTS: SITE_PARTS,
    sitePartForDraft: sitePartForDraft,
    siteCheck: siteCheck,
    siteCreate: siteCreate,
    sitePull: sitePull,
    sitePush: sitePush,
    syncSitePart: syncSitePart,
    canUpload: canUpload,
    pickMedia: pickMedia,
    chooseImage: chooseImage,
    chooseLocalImage: chooseLocalImage,
    imageMarkdown: imageMarkdown
  };
})();
