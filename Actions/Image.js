// Action "Bear: Image"
// Single Script step. Shows the images uploaded to the blog as a grid of
// thumbnails. Choose one, write a description (alt text), then insert
// ![description](url) at the cursor or copy it.
// On the Mac, "Upload..." sends a new image from the folder chosen with the
// "BearBlog-Images" bookmark; Drafts asks for the folder the first time.
// iPhone and iPad can browse and insert, not upload.

require("bearblog.js");

function main() {
  const cred = BearBlog.credential();
  if (!cred) {
    context.cancel("Run Bear: Configure first");
    return;
  }
  const client = new BearBlog.Client(cred);

  const choice = BearBlog.chooseImage(client, { title: "Bear: Image", mode: "insert" });
  if (!choice || !choice.url) {
    context.cancel();
    return;
  }

  const md = BearBlog.imageMarkdown(choice.alt, choice.url);
  if (choice.action === "copy") {
    app.setClipboard(md);
    app.displayInfoMessage("Copied: " + choice.name);
  } else {
    editor.setSelectedText(md);
    editor.activate();
  }
}

try {
  main();
} catch (e) {
  let msg = e.rateLimited
    ? "Rate limit reached" + (e.retryAfter ? ", retry in " + e.retryAfter + " s" : "") + "."
    : "Image failed: " + e.message;
  if (e.status === 403) msg += "\nThe blog is not upgraded, or the API key has no access to media.";
  alert(msg);
  context.fail(msg);
}
