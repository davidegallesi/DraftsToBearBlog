// Bear Blog actions for Drafts, version 1.0.4
// Copyright (c) 2026 Davide Gallesi
// SPDX-License-Identifier: MIT

// Action "Bear: Configure"
// Single Script step. Shows which blog the stored credentials belong to,
// after testing them. If Drafts has no credentials yet, it asks for the
// blog address and the API key first.
// To use another blog or key: Drafts Settings > Credentials, Forget
// "bearblog", then run Configure again.
// A key or address that fails the test is not kept.
// The state file keeps only the blog name, never the key.

require("bearblog.js");

const HOW_TO_CHANGE = "To use a different blog or API key, open Drafts " +
  "Settings > Credentials, choose Forget on \"bearblog\", then run " +
  "Bear: Configure again.";

function main() {
  const state = BearBlog.loadState();

  // Reads the stored credentials; asks for them only if there are none.
  const cred = BearBlog.credential();
  if (!cred) {
    context.cancel("Configuration cancelled");
    return;
  }

  let blog;
  try {
    blog = new BearBlog.Client(cred).getBlog();
  } catch (e) {
    const wrong = e.customDomain || e.status === 401 || e.status === 403 || e.status === 404;
    let msg = e.customDomain ? e.message : "Connection test failed: " + e.message;
    if (e.status === 401) msg += "\nMissing or wrong API key.";
    if (e.status === 403) msg += "\nThe blog is not on an upgraded plan.";
    if (e.status === 404) msg += "\nCheck the blog address.";
    if (wrong) {
      // Saved in this run or before: either way it does not work, remove it.
      BearBlog.forgetCredential();
      delete state.configuredBlog;
      BearBlog.saveState(state);
      msg += "\n\nThese credentials were not kept. Run Bear: Configure again.";
    } else {
      msg += "\n\nThe credentials were kept: try again when the connection works.";
    }
    alert(msg);
    context.fail(msg);
    return;
  }

  const sub = BearBlog.normalizeSubdomain(cred.getValue("subdomain"));
  state.configuredBlog = sub;
  BearBlog.saveState(state);
  alert("Connected to:\n\n" + ((blog && blog.title) || sub) + "\n" + sub +
    ".bearblog.dev\n\n" + HOW_TO_CHANGE);
}

try {
  main();
} catch (e) {
  const msg = "Configure failed: " + e.message;
  alert(msg);
  context.fail(msg);
}
