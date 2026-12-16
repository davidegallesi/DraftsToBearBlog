// Bear Blog actions for Drafts, version 1.0.4
// Copyright (c) 2026 Davide Gallesi
// SPDX-License-Identifier: MIT

// bearblog.js
// Shared library for the Bear Blog actions in Drafts.
// Location: iCloud Drive/Drafts/Library/Scripts/bearblog.js
// Actions load it with: require("bearblog.js");
//
// A note contains only a title (first line) and body. Metadata
// (tags, language, description, slug, discovery feed) lives in the
// shared state file and is edited with the Properties action.

var BearBlog = (function () {
  const VERSION = "1.0.4";
  const CRED_ID = "bearblog";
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
      headers: { "Authorization": "Bearer " + this.key }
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

  function metaFrom(post) {
    return {
      tags: tagList(post.tags),
      lang: post.lang || "",
      meta_description: post.meta_description || "",
      slug: post.slug || "",
      discoverable: !!post.discoverable
    };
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
    syncSitePart: syncSitePart
  };
})();
