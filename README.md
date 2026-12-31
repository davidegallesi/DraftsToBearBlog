# Bear Blog actions for Drafts

Write in [Drafts](https://getdrafts.com), publish to [Bear Blog](https://bearblog.dev).

A small set of Drafts actions that publish notes to a Bear blog and keep the
two in sync, in both directions, on Mac, iPhone and iPad. A note contains only
a title (first line) and the text; everything else (type, status, tags,
language, description) is set from dialogs and never clutters the note.
Images uploaded to the blog can be browsed and inserted from Drafts, and on
the Mac new ones can be uploaded.

Version 1.1.0. Released under the MIT License (see `LICENSE`).

## Requirements

- Drafts with a Pro subscription, needed to create and edit actions.
- A Bear Blog **upgraded** plan: the API is only available on upgraded blogs.
- An API key with **write** access: in the Bear dashboard, go to Settings,
  then API, and generate one. A read-only key passes the connection test of
  Configure but cannot publish or upload. The API is described in the [Bear Blog API documentation](https://docs.bearblog.dev/api).
- Your blog's **original bearblog.dev address** (for example
  `name.bearblog.dev`). The API works only with this address: if your blog
  uses a custom domain, you still need the bearblog.dev one, shown in the
  Bear dashboard.

> **Important:** always use the original `name.bearblog.dev` address, never
> your custom domain. With a custom domain the actions cannot connect.

## What's in the package

```
Library/Scripts/bearblog.js   shared library used by every action
Actions/Configure.js          Bear: Configure
Actions/Sync.js               Bear: Sync
Actions/Publish.js            Bear: Publish
Actions/Properties.js         Bear: Properties
Actions/Site.js               Bear: Site
Actions/Image.js              Bear: Image
LICENSE
README.md
```

## Installation

1. Copy `Library/Scripts/bearblog.js` to
   `iCloud Drive/Drafts/Library/Scripts/bearblog.js`.
   Create the `Library/Scripts` folders if they do not exist.
2. In Drafts, create an action group named **Bear Blog**.
3. Create six actions in the group. Each one has a single **Script** step
   containing the matching file from `Actions/`:

   | Action name      | Script file    |
   |------------------|----------------|
   | Bear: Configure  | Configure.js   |
   | Bear: Sync       | Sync.js        |
   | Bear: Publish    | Publish.js     |
   | Bear: Properties | Properties.js  |
   | Bear: Site       | Site.js        |
   | Bear: Image      | Image.js       |

   Site and Image are optional: install Site if you want to edit the home
   page, navigation, theme CSS, preview image and favicon from Drafts, and
   Image to insert images in your notes.

4. Run **Bear: Configure**. Enter your blog's **bearblog.dev address** (for
   example `name.bearblog.dev`) and your API key. Use the bearblog.dev
   address even if your blog has a custom domain: the API does not accept
   custom domains. The action tests the connection.
5. Run **Bear: Sync** and choose *Whole blog* to import your existing posts
   and pages as notes.

The action group syncs between your devices through Drafts, and the library
and the state file through iCloud Drive. Drafts also syncs the stored
credentials, API key included: see *Security* below.

### Updating

When you update, replace **all** the files of the same version together: the
library and every action. Mixing versions can make actions stop working. The
`VERSION` line at the top of `bearblog.js` tells you which version you have.

## The actions

**Bear: Configure.** Tests the stored credentials and shows the blog they
belong to: its title and its bearblog.dev address. If Drafts has no
credentials yet, it first asks for the blog address and the API key. If you
already configured the actions on another device, the synced key is used
without asking.

The address must be the original bearblog.dev one (`name.bearblog.dev`, or
just `name`), not a custom domain: if you enter a custom domain, Configure
stops with a message explaining what to use. A key or an address that fails
the connection test is removed, so the other actions do not keep using it.

To use a different blog or key, open Drafts' Settings, Credentials, choose
*Forget* on `bearblog`, then run Configure again.

**Bear: Sync.** Aligns Drafts and Bear in both directions. If the open note
is linked to a post, you can sync *this note only* or the *whole blog*.
For each post, Sync:
- updates the note when the post changed on Bear;
- sends the note when it changed in Drafts;
- if only the status changed on Bear (for example you published a draft
  from the dashboard) and the text changed in Drafts, sends your text and
  keeps Bear's status;
- if the text changed on both sides, marks a **conflict** and changes
  nothing (see below).

Sync never changes a post's type or status: those are set with Publish or on
the Bear dashboard.

**Bear: Publish.** First publication of a note, or a change of type and
status. The dialog asks for:
- *Type*: post or page.
- *Status*: draft, published, or scheduled.
- *Publication date*: shows the post's current date; for a new note, the
  current time. Change it only if you want a different date: if you leave it
  as it is, an existing post keeps its original date. A future date requires
  the *Scheduled* status.

New notes default to a draft, so nothing goes online by accident.

**Bear: Properties.** Edits the note's metadata without touching its text:
- *Tags*: one field, comma separated. The dialog lists the post's current
  tags and the tags already used on the blog. Tags are cleaned up (spaces,
  empty entries, duplicates and a leading `#` are removed) and a tag that
  matches an existing one ignoring case takes the existing spelling. Tags
  that don't exist yet must be confirmed: *Create them* accepts them,
  *Edit tags* goes back to the dialog with your text.
- *Language*: a code such as `en` or `it`; empty means the blog default.
- *Description*: Bear's `meta_description`, used by search engines for the
  result snippet, by link previews, and as the excerpt when a post list
  shows descriptions.
- *Slug*: empty means automatic from the title.
- *Show in discovery feed*: Bear's discovery feed option.
- *Preview image*: Bear's `meta_image`, the image shown when the post is
  shared (social networks, messages). Type a URL, or use *Choose image...*
  to pick one from the images on the blog (see Bear: Image); in the grid,
  *No image* removes it.

Buttons:
- *Save*: keeps the properties in Drafts; they are sent on the next sync, or
  used on first publication.
- *Save and send*: sends **only the properties that differ from the post on
  Bear**, never the title or the text. Edits to the note that you have not
  synced yet stay private, even if the post is public. If the post changed
  on Bear since the last sync, the action lists the properties it would
  overwrite and asks for confirmation.
- *Open in browser*.

**Bear: Image.** Shows the images uploaded to the blog as a grid of
thumbnails, newest first, with a field to filter them by name. Click an
image, write a description (the alt text, read by screen readers and shown
when the image cannot load), then:
- *Insert* puts `![description](URL)` at the cursor (double-click an image
  to insert it at once);
- *Copy* puts the same text on the clipboard.

On the Mac, *Upload...* sends a new image to the blog. See *Images* below.

## Images

Bear: Image, and the *Choose image...* buttons of Properties and Site, use
the media endpoints of the Bear API.

**Browsing** works on Mac, iPhone and iPad: the grid shows up to 500 images,
loaded from Bear each time.

**Uploading works only on the Mac.** Drafts scripts cannot read binary files
or send them in the format the upload needs, so on the Mac the actions hand
the upload to `curl`, a command-line tool included in macOS, through
AppleScript. On iPhone and iPad the *Upload...* button is not shown: upload
from the Bear dashboard, then insert the image with Bear: Image.

**The images folder.** Uploads come from one folder of your choice. The
first time you choose *Upload...*, Drafts asks you to pick it, and remembers
it as a bookmark named `BearBlog-Images`. To use another folder, change or
delete that bookmark in Drafts' Settings, Bookmarks. The dialog lists the
images in the folder (JPEG, PNG, GIF, WebP, SVG, HEIC, AVIF); subfolders are
not shown.

**AppleScript permission.** The first upload also asks you to allow Drafts
to use its AppleScript folder (`~/Library/Application Scripts/
com.agiletortoise.Drafts-OSX`), where Drafts saves the scripts it runs.

**What Bear does with the file.** Bear resizes images to 1200 pixels wide
and converts them to WebP, except GIF and SVG. *Keep original size and
format* in the upload dialog skips this. Bear may also rename the file
(tidying the name, adding a suffix to duplicates): the actions always use
the URL Bear returns.

**Limits.** 10 MB per file, about 20 seconds for the upload, and 100 uploads
a day, on top of the 60 requests a minute.

**Deleting** is not offered: it is permanent, and the actions cannot tell
whether an image is still used in a post. Delete images from the Bear
dashboard.

## Home page, navigation and theme CSS

Besides posts and pages, the Bear API exposes some settings of the blog
itself. **Bear: Site** lets you edit three of them from Drafts, each in its
own note:

| Part       | What it is on Bear                                  |
|------------|-----------------------------------------------------|
| Home page  | the content of the home page, in Markdown/HTML      |
| Navigation | the links of the navigation menu, in Markdown       |
| Theme CSS  | the custom CSS of the theme                         |

**First run for a part.** Run Bear: Site and choose the part: the action
downloads it from Bear into a new note and opens it. The first line of the
note is a label, such as `# Bear: theme CSS`, used only to recognise the
note: it is never sent. Everything below it is the content on Bear, exactly
as it will be sent back.

**Editing.** Edit the note, then run Bear: Site from it: the action
recognises the part by itself and does not ask which one. Then:
- if you changed the note, it asks for confirmation and sends it;
- if the part changed only on Bear, it updates the note;
- if it changed both in Drafts and on Bear, it asks which version to keep:
  *Send Drafts version* or *Get Bear version*;
- if nothing changed, it says so.

**With Sync.** Bear: Sync also aligns these notes, with the same rules as
posts: it sends your changes **without asking for confirmation**, takes the
changes made on Bear, and marks a conflict when both changed. Use Bear:
Site when you want a confirmation before sending, for example for the home
page, and to resolve a conflict.

These notes have the `bb` and `bb-site` tags. Their links are kept in the
shared state file, so they work from every device.

**Preview image and favicon.** Bear: Site also edits these two blog
settings, without a note: the *preview image* (`meta_image`, shown when
pages of the blog are shared) and the *favicon* (the icon in the browser
tab). Type the value as you would in the dashboard, or use *Choose preview
image...* and *Choose favicon...* to pick an image from the blog. *Save*
sends only what changed.

**What is not included.** Other blog settings (title, description of the
blog, robots.txt, date format) and the footer directive are not
managed by the actions: edit them from the Bear dashboard. The footer is not
exposed by the API at all.

**A note on the theme CSS.** With Theme CSS your stylesheet becomes a note
in Drafts, and a mistake in it goes online at the next send. Bear does not
validate it: if something looks wrong after sending, fix the note and send
it again, or restore the previous version from Drafts' version history.

## Tags in Drafts

Every note linked to Bear gets the `bb` tag, plus:

- status: `bb-published`, `bb-draft`, `bb-scheduled`
- type: `bb-post`, `bb-page`
- site notes (Bear: Site): `bb-site`
- attention: `bb-modified` (local changes waiting to be sent),
  `bb-conflict` (text changed both in Drafts and on Bear; the note is also
  flagged), `bb-removed` (the post was deleted on Bear)

Tags are updated when an action runs, not while you type. Workspaces
filtered by these tags work well as views of your blog.

## Conflicts

Sync never overwrites text that changed both in Drafts and on Bear. To
resolve a conflict:
- to keep the **Drafts** version, run Publish on the note: it asks for
  confirmation and overwrites the post;
- to keep the **Bear** version, delete the note and run Sync: the note is
  recreated from the post.

## Good to know

- **Rate limit.** Bear allows 60 requests per minute. A first sync of a
  large blog may stop at the limit: run Sync again and it continues where it
  stopped.
- **Scheduled posts.** Bear does not refresh the home page when a scheduled
  post goes live. The first sync after the scheduled time forces the refresh.
- **Images** are inserted as links: the note contains `![description](URL)`
  and the image lives on Bear. See *Images*.
- **Hashtags** in the text stay text: tags are set only with Properties.
- **Custom domains.** The actions always talk to Bear through the original
  bearblog.dev address, even if readers reach your blog through a custom
  domain. Your custom domain keeps working as usual for your readers.
- **One blog** per Drafts installation.

## Security

A Bear API key works for one blog and has either read or write access. A key
with write access, which the actions need, gives **full access to your
blog**: anyone who has it can create, edit and delete posts, and upload and
delete images. This is how the actions handle it.

**Where the key is stored.** Bear: Configure hands the blog address and the
key to Drafts' credential store, through Drafts' standard `Credential`
scripting object, under the identifier `bearblog`. The actions read it from
there each time they run. How Drafts protects its credential store is up to
Drafts and the operating system; Drafts does not document the details (it is
commonly assumed to use the system Keychain, but that is not officially
stated). In practice, the key is as safe as the device it is stored on.

**The key syncs between your devices.** Drafts syncs its stored credentials:
a key entered on the Mac is available on your iPhone and iPad without typing
it again. This also means the key is present on every device where you use
Drafts with the same account, so each of them needs the same care (a
passcode, FileVault on the Mac). How Drafts syncs and protects credentials is
not documented. Forgetting the key in Drafts' Settings removes it from all
your devices.

**Where the key is never stored.** Not in the action code, not in the
library, not in notes, not in logs or error messages, and not in the state
file. You can share or publish these actions without exposing your key.

**In transit.** The key is sent with every request to Bear, in the
`Authorization` header, as the API requires. Requests go only to
`https://bearblog.dev` over an encrypted HTTPS connection: someone on the
same network can see that you are talking to bearblog.dev, but not the key.
Every request identifies itself as `BearBlog-Drafts` and the version, as Bear
requires; nothing else about you or your device is sent.

**Uploads on the Mac.** For an upload the key goes from the script to
`curl` through a pipe (its standard input): it is never written to a file
and never appears on a command line, where other programs on the Mac could
see it in the list of running processes. Uploaded images are public: anyone
with the URL can open them, whether or not a post uses them.

**What the state file contains.** `iCloud Drive/Drafts/BearBlog/state.json`
links notes to posts and keeps, for each post, its uid, fingerprints of the
text used to detect changes, its status and dates, and its metadata (tags,
language, description, slug, preview image), plus the name of the
configured blog. It contains **no key**. It does hold the metadata of notes not yet published,
so do not delete it.

**Other Drafts actions can read the key.** Any Drafts action can read a
credential if it knows its identifier. A malicious third-party action could
read `bearblog`. Install only actions you trust or whose code you have read.

**If the key may be exposed** (a lost device, a shared backup, a suspicious
action): regenerate it from Settings, then API, in the Bear dashboard. The
old key stops working at once. Then forget `bearblog` in Drafts' Settings,
Credentials, run Bear: Configure and enter the new key; check on your other devices that the actions still
work, and run Configure there too if they ask for the key.

**Removing the key.** Open Drafts' Settings, Credentials, and choose
*Forget* on `bearblog`. Because credentials sync, this removes it from your
other devices too. If you set up the actions with version 1.0.2 or earlier,
the entry may be missing from that list even though the key is stored and
works: those versions removed and saved the credential in the same run,
which hides it. To fix it, create a temporary action with a single Script
step containing this line, run it once, then delete the action and run
Configure again:

```javascript
Credential.create("bearblog", "Bear Blog").forget();
```

On the Mac the list can take a moment, or a sync with another device, to
show a new entry.

## Links

- [Bear Blog API documentation](https://docs.bearblog.dev/api): endpoints,
  fields, errors and rate limits used by these actions.
- [Drafts scripting reference](https://scripting.getdrafts.com): the
  `Credential`, `HTTP`, `Draft` and `Prompt` objects used by the scripts.
- [Drafts: Credentials](https://docs.getdrafts.com/docs/settings/credentials):
  how Drafts lists and removes stored credentials.
- [Drafts: Bookmarks](https://docs.getdrafts.com/docs/settings/bookmarks):
  how Drafts gets access to folders outside its own, used for uploads.
- [Drafts: AppleScript](https://docs.getdrafts.com/docs/automation/applescript):
  how Drafts runs AppleScript on the Mac.

## Changelog

**1.1.0**
- Image (new action): browse the images uploaded to the blog as a grid of
  thumbnails, filter them by name, insert `![description](URL)` at the
  cursor or copy it.
- Image: on the Mac, upload new images from a folder of your choice, with
  the option to keep their original size and format.
- Properties: *Preview image* of a post, typed or chosen from the blog.
- Site: *Preview image and favicon* of the blog, typed or chosen from the
  blog.
- Every request now sends an explicit User-Agent, `BearBlog-Drafts/1.1.0`,
  as the Bear API now requires.
- Documentation: Bear keys can be read-only; the actions need write access.
- Scripts no longer carry an author and license header: the license is in
  `LICENSE`.

**1.0.4**
- Configure: one simple dialog. With valid credentials it shows the blog
  they belong to; without credentials it asks for them. *Change* and
  *Forget* are gone: credentials are removed from Drafts' Settings,
  Credentials, which now lists them.

**1.0.3**
- Configure: never removes and saves the credential in the same run. Doing
  so hid the `bearblog` entry from Drafts' Settings, Credentials. *Change*
  now removes the credentials and asks to run Configure again.
- Configure: *Change* and *Forget* also clear the configured blog name, so
  Configure no longer shows a blog without a key.
- Configure: a key or an address that fails the connection test is not kept.
- Configure: a key synced from another device is used without asking.

**1.0.2**
- Documentation: Drafts syncs stored credentials between devices, so the
  API key is available, and can be forgotten, on all of them. Version 1.0
  wrongly said the key stays on one device.
- Configure: *Forget on this device* is now *Forget*, and warns that the key
  may be removed from the other devices too.

**1.0.1**
- Properties: *Save and send* sends only the properties that changed, never
  the title or the text. Previously it sent the whole note, which could
  publish unsynced edits to a public post and overwrite text changed on Bear.
- Properties: asks before overwriting properties of a post that changed on
  Bear since the last sync.

**1.0**
- Configure: blog address and API key stored in Drafts credentials, with
  *Test connection*, *Change* and *Forget*; clear message
  when a custom domain is entered instead of the bearblog.dev address.
- Sync: two-way sync of posts and pages, for the open note or the whole
  blog; the dialog always says what is about to happen.
- Sync: changes made on Bear update the note, changes made in Drafts are
  sent; a status change on Bear with local text edits is not a conflict.
- Sync: real conflicts (text changed on both sides) are tagged and flagged,
  never overwritten.
- Sync: stops cleanly at Bear's rate limit and continues on the next run.
- Sync: forces Bear to refresh the home page after a scheduled post goes live.
- Publish: post or page, draft, published or scheduled, with the
  publication date; new notes default to a draft.
- Publish: an existing post keeps its original date unless you change it;
  the status is sent only when it changes.
- Properties: tags in a single field with the post's current tags and the
  blog's tags as a hint, automatic clean-up, existing spelling reused, new
  tags confirmed.
- Properties: language, description, slug, discovery feed, open in browser.
- Site: home page, navigation and theme CSS edited from Drafts notes, with
  confirmation before sending; also aligned by Sync.
- Clean notes: title and text only; metadata kept in the shared state file.
- Status and type tags in Drafts (`bb-published`, `bb-draft`,
  `bb-scheduled`, `bb-post`, `bb-page`, `bb-modified`, `bb-conflict`,
  `bb-removed`).
