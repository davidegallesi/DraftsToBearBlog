// Bear Blog actions for Drafts, version 1.0
// Copyright (c) 2026 Davide Gallesi
// SPDX-License-Identifier: MIT

// Action "Bear: Site"
// Single Script step. Edits the blog's home page, navigation and theme CSS
// from Drafts. Each one lives in its own note: the first line is a label and
// is never sent, everything below it is the content on Bear.
// First run for a part: downloads it from Bear into a new note.
// Later runs: sends the note (after asking), updates it from Bear, or asks
// which version to keep when both changed. Bear: Sync aligns these notes too.

require("bearblog.js");

function choosePart(state) {
  const own = BearBlog.sitePartForDraft(state, draft);
  if (own) return own;
  const p = Prompt.create();
  p.title = "Bear: Site";
  p.message = "Which part of the blog?";
  BearBlog.SITE_PARTS.forEach(function (part) { p.addButton(part.label); });
  if (!p.show()) return null;
  return BearBlog.SITE_PARTS.filter(function (part) { return part.label === p.buttonPressed; })[0];
}

function main() {
  const cred = BearBlog.credential(false);
  if (!cred) {
    context.cancel("Run Bear: Configure first");
    return;
  }
  const client = new BearBlog.Client(cred);
  const state = BearBlog.loadState();

  const part = choosePart(state);
  if (!part) { context.cancel(); return; }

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
