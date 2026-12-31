// Action "Bear: Properties"
// Single Script step. Shows and edits the current note's metadata
// (tags, language, description, slug, discovery feed, preview image) without
// touching its text.
// Tags are typed in a single field, comma separated; the post's current tags
// and those already used on the blog are listed in the dialog as a hint.
// New tags must be confirmed.
// The preview image is the one shown when the post is shared; "Choose
// image..." picks it from the images on the blog (and on the Mac can upload
// a new one).

require("bearblog.js");

// Splits the tag field and cleans it: trims, drops empty entries and a
// leading #, reuses the spelling of an existing tag that matches ignoring
// case, removes duplicates (also ignoring case).
function normalizeTags(text, known) {
  const byLower = {};
  known.forEach(function (t) { byLower[t.toLowerCase()] = t; });
  const seen = {};
  const out = [];
  String(text || "").split(",").forEach(function (raw) {
    let t = raw.trim().replace(/^#+/, "").trim();
    if (!t) return;
    const key = t.toLowerCase();
    if (byLower[key]) t = byLower[key];
    if (seen[key]) return;
    seen[key] = true;
    out.push(t);
  });
  return out;
}

// Tags not used anywhere on the blog yet.
function newTags(tags, known) {
  const lower = known.map(function (t) { return t.toLowerCase(); });
  return tags.filter(function (t) { return lower.indexOf(t.toLowerCase()) < 0; });
}

function main() {
  const state = BearBlog.loadState();
  BearBlog.migrateNote(state, draft);

  const uid = BearBlog.uidForDraft(state, draft);
  const entry = uid ? state.posts[uid] : null;
  const meta = BearBlog.getMeta(state, draft) || BearBlog.emptyMeta();

  const known = BearBlog.knownTags(state);

  let message = BearBlog.describe(entry);
  if (!entry && meta.published_date) {
    message += "\nDate: " + new Date(meta.published_date).toLocaleString(undefined,
      { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
    if (meta.is_page) message += " (page)";
  }
  const current = meta.tags || [];
  message += current.length
    ? "\n\nTags on this post: " + current.join(", ")
    : "\n\nNo tags on this post.";
  message += known.length
    ? "\nTags in use on the blog: " + known.join(", ")
    : "\nNo tags in use on the blog yet.";

  // Values shown in the dialog; kept when going back to edit the tags.
  const values = {
    tags: (meta.tags || []).join(", "),
    lang: meta.lang || "",
    desc: meta.meta_description || "",
    slug: meta.slug || "",
    disc: !!meta.discoverable,
    image: meta.meta_image || ""
  };
  let client = null;

  let button = null;
  let tags = null;

  while (true) {
    const p = Prompt.create();
    p.title = "Properties";
    p.message = message;
    p.addTextField("tags", "Tags", values.tags,
      { placeholder: "comma separated", autocapitalization: "none", autocorrect: false });
    p.addTextField("lang", "Language", values.lang,
      { placeholder: "blog default (or a code: en, it, fr...)", autocapitalization: "none", autocorrect: false });
    p.addTextView("desc", "Description", values.desc, { height: 80 });
    p.addTextField("slug", "Slug", values.slug,
      { placeholder: "automatic from title", autocapitalization: "none", autocorrect: false });
    p.addSwitch("disc", "Show in discovery feed", values.disc);
    p.addTextField("image", "Preview image", values.image,
      { placeholder: "none (URL of an image)", autocapitalization: "none", autocorrect: false });

    p.addButton("Save");
    p.addButton("Choose image\u2026");
    if (uid) p.addButton("Save and send");
    if (entry && entry.url) p.addButton("Open in browser");

    if (!p.show()) {
      context.cancel();
      return;
    }

    if (p.buttonPressed === "Open in browser") {
      app.openURL(entry.url);
      return;
    }

    values.tags = p.fieldValues["tags"] || "";
    values.lang = p.fieldValues["lang"] || "";
    values.desc = p.fieldValues["desc"] || "";
    values.slug = p.fieldValues["slug"] || "";
    values.disc = !!p.fieldValues["disc"];
    values.image = (p.fieldValues["image"] || "").trim();
    button = p.buttonPressed;

    if (button === "Choose image\u2026") {
      if (!client) {
        const cred = BearBlog.credential();
        if (!cred) continue;
        client = new BearBlog.Client(cred);
      }
      const choice = BearBlog.chooseImage(client,
        { title: "Preview image", mode: "select", current: values.image });
      if (choice && choice.action === "use") values.image = choice.url;
      if (choice && choice.action === "none") values.image = "";
      continue;
    }

    tags = normalizeTags(values.tags, known);
    const created = newTags(tags, known);
    if (!created.length) break;

    // New tags: confirm them, or go back to the dialog with the text as typed.
    const c = Prompt.create();
    c.title = "New tags";
    c.message = "These tags are not used on the blog yet:\n\n" + created.join(", ");
    c.addButton("Create them");
    c.addButton("Edit tags");
    if (!c.show()) {
      context.cancel();
      return;
    }
    if (c.buttonPressed === "Create them") break;
  }

  const lang = values.lang.trim().toLowerCase();

  // Keeps fields the dialog does not show (date and type of imported posts).
  const newMeta = Object.assign({}, meta, {
    tags: tags,
    lang: lang,
    meta_description: values.desc.trim(),
    slug: values.slug.trim(),
    discoverable: values.disc
  });
  // Only when changed, so notes without an image keep the same metadata.
  if (values.image !== (meta.meta_image || "")) newMeta.meta_image = values.image;

  const changed = BearBlog.setMeta(state, draft, newMeta);

  if (button === "Save and send") {
    const cred = BearBlog.credential();
    if (!cred) {
      BearBlog.saveState(state);
      context.cancel("Run Bear: Configure first");
      return;
    }
    // Only the properties are sent, never the title or the text.
    const labels = {
      tags: "tags", lang: "language", meta_description: "description",
      slug: "slug", discoverable: "discovery feed", meta_image: "preview image"
    };
    const readable = function (names) {
      return names.map(function (n) { return labels[n] || n; }).join(", ");
    };
    let sent;
    try {
      sent = BearBlog.pushMeta(new BearBlog.Client(cred), state, uid, draft, function (names) {
        const c = Prompt.create();
        c.title = "Changed on Bear";
        c.message = "The post changed on Bear since the last sync. Sending will overwrite " +
          "these properties there: " + readable(names) + ".\n\nThe text of the post is not sent.";
        c.addButton("Overwrite");
        return c.show();
      });
    } finally {
      BearBlog.saveState(state);
    }
    if (sent === null) {
      app.displayInfoMessage("Saved in Drafts, not sent");
    } else if (!sent.length) {
      app.displayInfoMessage("Properties already match Bear");
    } else {
      app.displaySuccessMessage("Sent to Bear: " + readable(sent));
    }
    return;
  }

  BearBlog.saveState(state);
  if (changed && uid) {
    draft.addTag("bb-modified");
    draft.update();
    app.displaySuccessMessage("Saved, will be sent on next sync");
  } else if (changed) {
    app.displaySuccessMessage("Saved, will be used when publishing");
  } else {
    app.displayInfoMessage("No changes");
  }
}

try {
  main();
} catch (e) {
  const msg = e.rateLimited
    ? "Rate limit reached" + (e.retryAfter ? ", retry in " + e.retryAfter + " s" : "") + "."
    : "Operation failed: " + e.message;
  alert(msg);
  context.fail(msg);
}
