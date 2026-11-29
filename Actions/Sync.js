// Bear Blog actions for Drafts, version 1.0
// Copyright (c) 2026 Davide Gallesi
// SPDX-License-Identifier: MIT

// Action "Bear: Sync"
// Single Script step. Aligns Drafts and Bear in both directions.
// Asks whether to sync the open note (when it is linked to a post) or the
// whole blog.

require("bearblog.js");

function rateMsg(e) {
  return "Rate limit of 60 requests per minute reached" +
    (e.retryAfter ? " (retry in " + e.retryAfter + " s)" : "") + ".";
}

// ---------- Current note only ----------

function syncNote(client, state, uid) {
  let full;
  try {
    full = client.getPost(uid);
  } catch (e) {
    if (e.status !== 404) throw e;
    BearBlog.applyTags(draft, ["bb-removed"]);
    draft.update();
    if (state.posts[uid].meta) state.drafts[draft.uuid] = state.posts[uid].meta;
    delete state.posts[uid];
    BearBlog.saveState(state);
    app.displayWarningMessage("The post no longer exists on Bear");
    return;
  }

  let result;
  try {
    result = BearBlog.reconcile(client, state, full, true);
  } finally {
    BearBlog.saveState(state);
  }

  const messages = {
    unchanged: "Already in sync",
    updated: "Note updated from Bear",
    sent: "Changes sent to Bear",
    conflicts: "Conflict: text changed both here and on Bear",
    created: "Note recreated from Bear"
  };
  const msg = messages[result] || result;
  if (result === "conflicts") app.displayWarningMessage(msg);
  else app.displaySuccessMessage(msg);
}

// ---------- Site note (home page, navigation, theme CSS) ----------

function syncSiteNote(client, state, part) {
  const result = BearBlog.syncSitePart(client, state, part, client.getBlog());
  BearBlog.saveState(state);
  const messages = {
    unchanged: part.label + ": already in sync",
    updated: part.label + " updated from Bear",
    sent: part.label + " sent to Bear",
    conflicts: part.label + ": changed both here and on Bear. Use Bear: Site to choose"
  };
  const msg = messages[result] || result;
  if (result === "conflicts") app.displayWarningMessage(msg);
  else app.displaySuccessMessage(msg);
}

// ---------- Whole blog ----------

function syncAll(client, state) {
  const report = {
    created: 0, updated: 0, sent: 0,
    conflicts: 0, removed: 0, unchanged: 0, errors: 0
  };
  const errors = [];
  let stopped = null;

  try {
    const remote = client.listAll();
    const seen = {};

    for (const p of remote) {
      seen[p.uid] = true;
      try {
        report[BearBlog.reconcile(client, state, p, false)]++;
      } catch (e) {
        if (e.rateLimited) throw e;
        report.errors++;
        errors.push((p.title || p.uid) + ": " + e.message);
      }
    }

    // Linked posts that no longer exist on Bear: the note stays,
    // tagged, and keeps its metadata.
    for (const uid in state.posts) {
      if (seen[uid]) continue;
      const d = Draft.find(state.posts[uid].draft);
      if (d && !d.isTrashed) {
        BearBlog.applyTags(d, ["bb-removed"]);
        d.update();
        if (state.posts[uid].meta) state.drafts[d.uuid] = state.posts[uid].meta;
      }
      delete state.posts[uid];
      report.removed++;
    }

    // Home page, navigation and theme CSS, for the parts that have a note.
    if (state.site && Object.keys(state.site).length) {
      const blog = client.getBlog();
      BearBlog.SITE_PARTS.forEach(function (part) {
        try {
          const r = BearBlog.syncSitePart(client, state, part, blog);
          if (r !== "missing") report[r]++;
        } catch (e) {
          if (e.rateLimited) throw e;
          report.errors++;
          errors.push(part.label + ": " + e.message);
        }
      });
    }

  } catch (e) {
    stopped = e.rateLimited
      ? rateMsg(e) + " Progress is saved: run Sync again to continue."
      : e.message;
  } finally {
    BearBlog.saveState(state);
  }

  let summary =
    "New from Bear: " + report.created +
    "\nUpdated from Bear: " + report.updated +
    "\nSent to Bear: " + report.sent +
    "\nConflicts: " + report.conflicts +
    "\nRemoved from Bear: " + report.removed +
    "\nUnchanged: " + report.unchanged +
    "\nRequests: " + client.requests;
  if (errors.length) summary += "\n\nErrors:\n" + errors.join("\n");

  if (stopped) {
    alert("Sync interrupted\n\n" + stopped + "\n\n" + summary);
    context.fail(stopped);
  } else {
    alert("Sync complete\n\n" + summary);
  }
}

// ---------- Start ----------

function main() {
  const cred = BearBlog.credential(false);
  if (!cred) {
    context.cancel("Run Bear: Configure first");
    return;
  }

  const client = new BearBlog.Client(cred);
  const state = BearBlog.loadState();
  const uid = draft ? BearBlog.uidForDraft(state, draft) : null;
  const sitePart = BearBlog.sitePartForDraft(state, draft);
  const title = sitePart ? sitePart.label :
    (draft ? (BearBlog.parseNote(draft.content).title || "Untitled") : "");

  // The dialog always appears, so it is clear what is about to happen.
  const p = Prompt.create();
  p.title = "Sync";
  if (uid || sitePart) {
    p.message = "Open note:\n" + title;
    p.addButton("This note only");
  } else {
    p.message = (title ? "\"" + title + "\" is not on Bear yet." : "No note open.") +
      "\nUse Publish to send a new note.";
  }
  p.addButton("Whole blog");
  if (!p.show()) {
    context.cancel();
    return;
  }

  if (p.buttonPressed === "This note only") {
    if (sitePart) syncSiteNote(client, state, sitePart);
    else syncNote(client, state, uid);
  } else {
    syncAll(client, state);
  }
}

try {
  main();
} catch (e) {
  const msg = e.rateLimited ? rateMsg(e) : "Sync failed: " + e.message;
  alert(msg);
  context.fail(msg);
}
