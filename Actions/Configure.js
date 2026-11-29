// Bear Blog actions for Drafts, version 1.0
// Copyright (c) 2026 Davide Gallesi
// SPDX-License-Identifier: MIT

// Action "Bear: Configure"
// Single Script step. First run: asks for blog and API key and tests the
// connection. Later runs: shows the configured blog and offers to test the
// connection, change the credentials or forget them on this device.
// The state file keeps only the blog name, never the key.

require("bearblog.js");

function connect(cred, state) {
  const blog = new BearBlog.Client(cred).getBlog();
  state.configuredBlog = BearBlog.normalizeSubdomain(cred.getValue("subdomain"));
  BearBlog.saveState(state);
  app.displaySuccessMessage("Connected to: " + ((blog && blog.title) || state.configuredBlog));
}

function main() {
  const state = BearBlog.loadState();

  if (state.configuredBlog) {
    const p = Prompt.create();
    p.title = "Bear Blog";
    p.message = "Configured for " + state.configuredBlog + ".bearblog.dev";
    p.addButton("Test connection");
    p.addButton("Change");
    p.addButton("Forget on this device");
    if (!p.show()) {
      context.cancel();
      return;
    }
    if (p.buttonPressed === "Forget on this device") {
      const f = Prompt.create();
      f.title = "Forget credentials";
      f.message = "Remove the blog address and API key from this device? " +
        "Other devices keep theirs. The actions will ask for them again on next use.";
      f.addButton("Forget");
      if (!f.show()) {
        context.cancel();
        return;
      }
      BearBlog.forgetCredential();
      app.displaySuccessMessage("Credentials removed from this device");
      return;
    }
    if (p.buttonPressed === "Test connection") {
      // Asks for the credentials only if this device does not have them yet.
      const cred = BearBlog.credential(false);
      if (!cred) {
        context.cancel();
        return;
      }
      connect(cred, state);
      return;
    }
  }

  const cred = BearBlog.credential(true);
  if (!cred) {
    delete state.configuredBlog;
    BearBlog.saveState(state);
    alert("No credentials saved on this device: the actions will ask for them on next use.");
    context.cancel();
    return;
  }
  connect(cred, state);
}

try {
  main();
} catch (e) {
  let msg = e.customDomain ? e.message : "Connection test failed: " + e.message;
  if (e.customDomain) msg += "\nRun Bear: Configure again and choose Change.";
  if (e.status === 401) msg += "\nMissing or wrong API key.";
  if (e.status === 403) msg += "\nThe blog is not on a paid plan.";
  if (e.status === 404) msg += "\nCheck the blog address.";
  alert(msg);
  context.fail(msg);
}
