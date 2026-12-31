// Action "Bear: Site"
// Single Script step. Edits the blog's home page, navigation and theme CSS
// from Drafts. Each one lives in its own note: the first line is a label and
// is never sent, everything below it is the content on Bear.
// First run for a part: downloads it from Bear into a new note.
// Later runs: sends the note (after asking), updates it from Bear, or asks
// which version to keep when both changed. Bear: Sync aligns these notes too.
// "Preview image and favicon" edits those two blog settings directly, with
// no note: they can be typed, or chosen from the images on the blog.

require("bearblog.js");

const IMAGES = "Preview image and favicon";

function choosePart(state) {
  const own = BearBlog.sitePartForDraft(state, draft);
  if (own) return own;
  const p = Prompt.create();
  p.title = "Bear: Site";
  p.message = "Which part of the blog?";
  BearBlog.SITE_PARTS.forEach(function (part) { p.addButton(part.label); });
  p.addButton(IMAGES);
  if (!p.show()) return null;
  if (p.buttonPressed === IMAGES) return IMAGES;
  return BearBlog.SITE_PARTS.filter(function (part) { return part.label === p.buttonPressed; })[0];
}

// Preview image (shown when pages of the blog are shared) and favicon (the
// icon in the browser tab). Values are sent as typed, as in the dashboard.
function editImages(client) {
  const blog = client.getBlog();
  const values = { meta_image: blog.meta_image || "", favicon: blog.favicon || "" };
  const CHOOSE_PREVIEW = "Choose preview image\u2026";
  const CHOOSE_FAVICON = "Choose favicon\u2026";

  while (true) {
    const p = Prompt.create();
    p.title = IMAGES;
    p.message = "Preview image: shown when pages of the blog are shared.\n" +
      "Favicon: the small icon in the browser tab.";
    p.addTextField("meta_image", "Preview image", values.meta_image,
      { placeholder: "none (URL of an image)", autocapitalization: "none", autocorrect: false });
    p.addTextField("favicon", "Favicon", values.favicon,
      { placeholder: "as in the dashboard", autocapitalization: "none", autocorrect: false });
    p.addButton("Save");
    p.addButton(CHOOSE_PREVIEW);
    p.addButton(CHOOSE_FAVICON);
    if (!p.show()) { context.cancel(); return; }

    values.meta_image = (p.fieldValues["meta_image"] || "").trim();
    values.favicon = (p.fieldValues["favicon"] || "").trim();

    if (p.buttonPressed === "Save") break;
    const field = p.buttonPressed === CHOOSE_PREVIEW ? "meta_image" : "favicon";
    const choice = BearBlog.chooseImage(client, {
      title: field === "favicon" ? "Favicon" : "Preview image",
      mode: "select", current: values[field]
    });
    if (choice && choice.action === "use") values[field] = choice.url;
    if (choice && choice.action === "none") values[field] = "";
  }

  const fields = {};
  if (values.meta_image !== (blog.meta_image || "")) fields.meta_image = values.meta_image;
  if (values.favicon !== (blog.favicon || "")) fields.favicon = values.favicon;
  if (!Object.keys(fields).length) {
    app.displayInfoMessage("No changes");
    return;
  }
  client.updateBlog(fields);
  app.displaySuccessMessage("Sent to Bear: " + Object.keys(fields).map(function (f) {
    return f === "favicon" ? "favicon" : "preview image";
  }).join(", "));
}

function main() {
  const cred = BearBlog.credential();
  if (!cred) {
    context.cancel("Run Bear: Configure first");
    return;
  }
  const client = new BearBlog.Client(cred);
  const state = BearBlog.loadState();

  const part = choosePart(state);
  if (!part) { context.cancel(); return; }
  if (part === IMAGES) { editImages(client); return; }

  const blog = client.getBlog();
  const info = BearBlog.siteCheck(state, part, blog);

  if (!info) {
    const d = BearBlog.siteCreate(state, part, blog);
    BearBlog.saveState(state);
    editor.load(d);
    app.displaySuccessMessage(part.label + " downloaded: edit the note, then run Site or Sync to send it");
    return;
  }

  if (!info.localChanged && !info.remoteChanged) {
    editor.load(info.d);
    app.displayInfoMessage(part.label + ": already in sync");
    return;
  }

  if (!info.localChanged) {
    BearBlog.sitePull(info);
    BearBlog.saveState(state);
    editor.load(info.d);
    app.displaySuccessMessage(part.label + " updated from Bear");
    return;
  }

  const p = Prompt.create();
  p.title = part.label;
  if (info.remoteChanged) {
    p.message = "Changed both in Drafts and on Bear since the last sync.";
    p.addButton("Send Drafts version");
    p.addButton("Get Bear version");
  } else {
    p.message = "Send this version to Bear?";
    p.addButton("Send");
  }
  if (!p.show()) { context.cancel(); return; }

  if (p.buttonPressed === "Get Bear version") {
    BearBlog.sitePull(info);
    BearBlog.saveState(state);
    editor.load(info.d);
    app.displaySuccessMessage(part.label + " replaced with the version on Bear");
    return;
  }

  BearBlog.sitePush(client, info);
  BearBlog.saveState(state);
  app.displaySuccessMessage(part.label + " sent to Bear");
}

try {
  main();
} catch (e) {
  const msg = e.rateLimited
    ? "Rate limit reached" + (e.retryAfter ? ", retry in " + e.retryAfter + " s" : "") + "."
    : "Site update failed: " + e.message;
  alert(msg);
  context.fail(msg);
}
