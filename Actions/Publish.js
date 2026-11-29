// Bear Blog actions for Drafts, version 1.0
// Copyright (c) 2026 Davide Gallesi
// SPDX-License-Identifier: MIT

// Action "Bear: Publish"
// Single Script step. Sends the current note to Bear, asking for type
// (post or page) and status (draft, published, scheduled).
// Creates the post if the note is not linked, otherwise updates it.
// Metadata comes from Bear: Properties.

require("bearblog.js");

function isFuture(d) {
  return d && new Date(d) > new Date();
}

function main() {
  const cred = BearBlog.credential(false);
  if (!cred) {
    context.cancel("Run Bear: Configure first");
    return;
  }

  const client = new BearBlog.Client(cred);
  const state = BearBlog.loadState();
  BearBlog.migrateNote(state, draft);
  const note = BearBlog.parseNote(draft.content);

  if (!note.title) {
    alert("The first line of the note must contain the title.");
    context.cancel();
    return;
  }

  let uid = BearBlog.uidForDraft(state, draft);
  let remote = null;

  // 1. If the note is linked, check the post on Bear.
  if (uid) {
    try {
      remote = client.getPost(uid);
    } catch (e) {
      if (e.status !== 404) throw e;
      const p404 = Prompt.create();
      p404.title = "Post not found";
      p404.message = "The post linked to this note no longer exists on Bear.";
      p404.addButton("Create as new post");
      if (!p404.show()) { context.cancel(); return; }
      // Metadata moves to the note, which becomes unlinked.
      state.drafts[draft.uuid] = state.posts[uid].meta || BearBlog.emptyMeta();
      delete state.posts[uid];
      uid = null;
    }
  }

  if (remote) {
    const entry = state.posts[uid];
    const remoteTextChanged = !entry.bodyHash ||
      BearBlog.textHash(remote.title, remote.content) !== entry.bodyHash;
    if (remote.last_modified !== entry.remoteModified && remoteTextChanged) {
      const pc = Prompt.create();
      pc.title = "Changed on Bear";
      pc.message = "The post text changed on Bear after the last sync. " +
        "Sending this note will overwrite those changes.";
      pc.addButton("Overwrite");
      if (!pc.show()) { context.cancel(); return; }
    }
  }

  // 2. Proposed values: the post's current ones; for a new note, those stored
  // in its properties (for example an imported post with its original date);
  // otherwise a draft post.
  const meta = BearBlog.getMeta(state, draft);
  let curType = "Post", curStatus = "Draft", curDate = null;
  if (!remote && meta) {
    if (meta.is_page) curType = "Page";
    if (meta.published_date) {
      curStatus = isFuture(meta.published_date) ? "Scheduled" : "Published";
      curDate = meta.published_date;
    }
  }
  if (remote) {
    curType = remote.is_page ? "Page" : "Post";
    curStatus = !BearBlog.isPublished(remote, false) ? "Draft" :
      (isFuture(remote.published_date) ? "Scheduled" : "Published");
    curDate = remote.published_date;
  }
  // The picker shows the current date of the post, if any. Without one it
  // proposes now (or in an hour for a new scheduled post).
  const initialDate = curDate ? new Date(curDate) : new Date();

  const p = Prompt.create();
  p.title = uid ? "Update on Bear" : "Send to Bear";
  p.message = note.title;
  p.addSelect("type", "Type", ["Post", "Page"], [curType], false);
  p.addSelect("status", "Status", ["Draft", "Published", "Scheduled"], [curStatus], false);
  p.addDatePicker("date", "Publication date", initialDate, { mode: "dateAndTime" });
  p.addButton(uid ? "Update" : "Send");
  if (!p.show()) { context.cancel(); return; }

  const type = p.fieldValues["type"][0];
  const status = p.fieldValues["status"][0];
  const date = p.fieldValues["date"];

  // 3. Fields: body, metadata from Properties, type and status from the dialog.
  const fields = BearBlog.noteFields(note, meta);
  fields.is_page = type === "Page";
  // Send "publish" only when the status really changes: Bear may treat it
  // as a new publication and reset the date.
  const wantPublish = status !== "Draft";
  if (!remote || BearBlog.isPublished(remote, false) !== wantPublish) {
    fields.publish = wantPublish;
  }

  // The picker works at minute precision: a difference under a minute means
  // the date was left as it was.
  const dateChanged = (date instanceof Date) &&
    Math.abs(date.getTime() - initialDate.getTime()) >= 60 * 1000;

  if (status === "Scheduled") {
    if (!(date instanceof Date) || date <= new Date()) {
      alert("Scheduling requires a future date.");
      context.cancel();
      return;
    }
    fields.published_date = date.toISOString();
  } else if (dateChanged) {
    // Date changed by hand: for a published post it must not be in the future.
    if (status === "Published" && date > new Date()) {
      alert("A future date means scheduling: choose Scheduled as the status.");
      context.cancel();
      return;
    }
    fields.published_date = date.toISOString();
  } else if (!remote && meta && meta.published_date && !isFuture(meta.published_date)) {
    // New note with a date in its properties (an imported post): keep it.
    fields.published_date = meta.published_date;
  } else if (status === "Published" && remote && isFuture(remote.published_date)) {
    // It was scheduled and should now go live immediately.
    fields.published_date = new Date().toISOString();
  } else if (remote && remote.published_date) {
    // Existing post, date left unchanged: send it back as it is, so Bear
    // keeps the original publication date.
    fields.published_date = remote.published_date;
  }

  // 4. Send.
  let saved = uid ? client.updatePost(uid, fields) : client.createPost(fields);
  if (!saved || !saved.last_modified) {
    saved = client.getPost((saved && saved.uid) || uid);
  }

  // Bear ignores "publish" on creation: apply it with a separate update.
  if (wantPublish && !BearBlog.isPublished(saved, false)) {
    const fix = { publish: true };
    if (fields.published_date) fix.published_date = fields.published_date;
    saved = client.updatePost(saved.uid, fix);
  }

  // 5. Align note and state.
  BearBlog.afterSave(state, draft, note, saved);

  BearBlog.saveState(state);

  const verb = !BearBlog.isPublished(saved, false) ? "Saved as draft" :
    (isFuture(saved.published_date) ? "Scheduled" : "Published");
  app.displaySuccessMessage(verb + (saved.is_page ? " (page)" : ""));
}

try {
  main();
} catch (e) {
  const msg = e.rateLimited
    ? "Rate limit reached" + (e.retryAfter ? ", retry in " + e.retryAfter + " s" : "") + "."
    : "Send failed: " + e.message;
  alert(msg);
  context.fail(msg);
}
