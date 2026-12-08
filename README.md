# Shelf

A small, local book and manga server. Point it at a folder; browse your tree of folders, tag
books, build reading lists, search, highlight and take notes in PDFs and EPUBs, open books in your own
programs, and read PDFs, EPUBs and comics (CBZ / ZIP) in the browser.

No user accounts, one optional pass key, one process, one SQLite file. **Your books are never copied** (unlike Calibre,
Shelf has no library of its own: your folders stay exactly as you keep them). The library is only
read, with deliberate exceptions: highlights and notes you add are saved inside that PDF
(see "Highlights and notes"), and you can rename files, move them to another folder, and
move them to a trash folder (see "Rename", "Move" and "Delete").

## Run it

**Docker** (nothing to install on the host except Docker). `shelf.sh` uses plain `docker` only, no
compose plugin:

```bash
./shelf.sh start ~/Documents/Books     # builds, starts, remembers the folder
# open http://localhost:4321
./shelf.sh stop | restart | logs | status | list
./shelf.sh start --readonly            # Shelf may never write to your books (no saving of highlights, no renaming)
```

Docker needs `sudo apt install docker.io` once. If your user isn't in the `docker` group the script
falls back to `sudo` by itself.

**Without Docker** (needs Node 22.13 or newer; there is no native add-on to compile or to trip over
an old glibc, so it runs on Ubuntu 20.04 as long as Node itself does):

```bash
sudo apt install poppler-utils          # PDF titles, page counts and covers
./shelf.sh native ~/Documents/Books     # installs dependencies the first time, then runs
```

Shelf's index uses the SQLite built into Node (`node:sqlite`), so the old `GLIBC_2.33 not found`
error from a prebuilt database add-on is gone.

### Where the data lives, and what to back up

Everything Shelf knows beyond your files is in one folder, `~/.local/share/shelf` by default:

- `shelf.db`: tags, reading lists, reading progress, your saved "Open with" programs, your display
  settings, the index.
  **This is the file to back up.** `./shelf.sh backup` (instance running) or Settings > "Download
  backup" makes a consistent copy; `./shelf.sh restore FILE` puts it back. Books are matched by content
  fingerprint, so a restore onto moved or renamed files still reattaches tags, lists and progress.
- `thumbs/`: cover cache. Rebuilt on demand, no need to back it up.
- A PDF's highlights, notes and drawings are **not** in there: they live inside the PDFs themselves. (An EPUB's highlights and notes are, in `epub_notes`.)
- Display settings (theme, card size, reader widths, EPUB text size, ...) are saved in `shelf.db` too, so
  every browser and device opening this shelf uses the same ones, and they are in the backup. A browser
  keeps a copy only so the page paints right before the server answers; the first time a shelf has no
  saved settings, what your browser already had is uploaded. Small per-browser conveniences (pen colour,
  reader-bar state) stay in the browser.

### Several libraries at once

Each library is an *instance* with its own name, port, data folder and container. Everything is
remembered per name, so afterwards `./shelf.sh restart --name private` is enough.

```bash
./shelf.sh start ~/Documents/Books                       # the default instance, port 4321
./shelf.sh start ~/mounted_decrypted/books --name private \
    --data ~/mounted_decrypted/shelf-data \
    --require-mount ~/mounted_decrypted --port 4322
./shelf.sh list                                          # all instances and whether they run
./shelf.sh stop --name private
```

### Shelf files: one file says where a library and its data live (native)

For a library you don't want mentioned anywhere outside it (an encrypted drive, say), skip the
registered-instance route above. It remembers things in `~/.config/shelf`. Describe the library in a
small JSON file that sits inside the drive, and nothing else remembers it:

```json
{ "name": "private", "library": "books", "data": "shelf-data", "port": 4322, "readonly": false,
  "passkey": "a long phrase", "host": "0.0.0.0", "requireMount": ["/home/you/mounted_decrypted"],
  "ignore": ["Samples"], "sessions": "~/docsessions/start.sh" }
```

```bash
./shelf.sh init ~/mounted_decrypted/shelf.json --library ~/mounted_decrypted/books   # writes it, then checks it
./shelf.sh check  ~/mounted_decrypted/shelf.json     # report only
./shelf.sh native ~/mounted_decrypted/shelf.json     # check, then run
```

- Paths may be absolute, start with `~/`, or be relative to the folder holding the file, so the whole
  folder can be mounted somewhere else and still work. `init` writes a full path (or `~/...`) exactly
  as you typed it; only a relative path you give it is stored relative to the file's folder (when it is
  inside it). Only `library` is required. If `data` is left
  out it is `shelf-data` next to the file, never a global folder. `name` is shown in the sidebar and tab
  title (handy with several instances); `requireMount` lists mount points that must really be mounted;
  `passkey` and `host` are described under "Pass key" below (`init` takes `--passkey` and `--host`).
- `ignore` (one folder, or a list) keeps folders out of the library: `"ignore": ["Samples", "Manga/Old scans",
  "@eaDir"]`. A bare name skips every folder with that name at any depth; a path is relative to the
  library (an absolute or `~/` path must lie inside it) and skips just that folder and everything below
  it. Names are case-sensitive. `init` takes `--ignore FOLDER` (repeat it); outside a shelf file,
  `SHELF_IGNORE` takes the same entries separated by `:`. Books already indexed from a folder you then
  ignore are treated like deleted files (they show as missing and go on the next cleanup, taking their
  tags and progress with them); take the folder off the list before cleaning up and they come back
  with everything intact. `check` prints what is ignored and warns about a path that doesn't exist.
- Before anything starts, the file is checked: valid JSON and known keys (typos are flagged), the library
  exists, is readable, is writable (unless `readonly`) and contains books, mounts are real mounts, the data
  folder is usable (a missing *parent* is refused, because creating it would write to the wrong disk), the
  library and data folders don't overlap, both lie inside the required mounts, the port is free, and the
  existing data **belongs to this library** (a sample of the books it knows must exist in the library).
  The server runs the same checks itself, so starting it by other means can't skip them. Any error means
  nothing is started and nothing is created.
- A shelf file is the only description: no instance is registered, nothing goes in `~/.config`, and
  nothing is written outside the two folders it names (scratch files are under the data folder too).
- Not for Docker yet, and options can't be mixed with a shelf file (edit the file instead).

For a library on an encrypted drive, keep the data folder on the drive too (as above), so tags, lists
and covers of that library exist only while it is unlocked, and stop that instance before you lock
the drive. `--require-mount` refuses to start (and creates nothing) unless the drive is mounted, and
stops Docker from auto-restarting the container after a reboot. If the drive is a FUSE mount made by
your own user (gocryptfs, EncFS, ...), the Docker daemon usually can't see into it: either add
`user_allow_other` to `/etc/fuse.conf` and mount with `-o allow_other`, or run that instance with
`./shelf.sh native ...` (same options).

### While developing: do I need to clean Docker each time?

No. `./shelf.sh start` rebuilds the image (cached layers, so seconds when only code changed),
replaces the old container, and your data is a normal folder outside Docker, so nothing is lost.
Rebuilds leave untagged old images behind; `./shelf.sh clean` removes them. If you work on the
frontend, `./shelf.sh native` is faster: edit, refresh the browser, no rebuild.

| Variable          | Default       | Meaning                                                   |
|-------------------|---------------|-----------------------------------------------------------|
| `LIBRARY_DIR`     | `./library`   | Folder to index                                           |
| `DATA_DIR`        | `./data`      | SQLite database and cover cache                           |
| `PORT`            | `4321`        | Port                                                      |
| `HOST`            | `127.0.0.1`   | Bind address. `0.0.0.0` opens it to your network: set a pass key |
| `SHELF_PASSKEY`   | none          | Require this pass key to open Shelf (see "Pass key")      |
| `SHELF_READONLY`  | off           | `1`: never write into the library (no saving highlights, no renaming) |
| `SHELF_SESSIONS`  | off           | Command that runs docsessions (see "Sessions")            |
| `SHELF_ALLOWED_HOSTS` | none      | Extra host names allowed in the Host header (reverse proxies) |

## Pass key

Set one and nobody who can reach the port gets anything (pages, scripts, covers, books, the API) without
it. It is one shared secret, not accounts.

```bash
SHELF_PASSKEY='a long phrase' HOST=0.0.0.0 ./shelf.sh native     # or "passkey" / "host" in a shelf file
```

- Visitors get a login page; a correct key sets a cookie (HttpOnly, SameSite=Strict, 30 days) that
  survives restarts. Changing the pass key logs everyone out. Settings > "Lock Shelf" signs out this browser.
- After 8 wrong guesses from one address in 10 minutes, further tries wait.
- It travels over plain HTTP unless you put HTTPS in front (a reverse proxy such as Caddy or nginx; add its
  host name to `SHELF_ALLOWED_HOSTS`). On a home network that is the usual trade-off; on anything wider, use HTTPS.
- Shelf warns at start when it listens beyond localhost without a pass key, and `check` does too.
- In a shelf file the key sits in the file: keep that file where only you can read it (on an encrypted
  drive that is already true). The key is never printed, logged or put in the data export.

## Does it find new files by itself?

Yes, in three ways: it scans when the server starts; it rescans quietly whenever you come back to
the browser tab (at most every 30 seconds, without moving what you're looking at); and the circular
arrow in the top bar rescans on demand (Shift-click re-reads every file's metadata). A rescan of
1,500 books that haven't changed takes about a tenth of a second. There is no always-on file watcher.

## What it stores, and cleaning up after itself

- Index, tags, lists, progress: one SQLite file. Covers: one small JPEG per book (about 60 KB), made
  lazily and keyed by the book's fingerprint.
- After every successful scan, covers that no book refers to any more (book deleted, or edited so
  its fingerprint changed), and stale temp files, are removed, and the database's write-ahead log is
  folded back in. Files that vanished are only hidden at first; "Missing books…" in settings lists them
  (path, when it was noticed, the tags, lists and progress Shelf still holds, and any present book that
  might be the same) and forgets them one by one or all at once, dropping their covers for good. A scan that finds nothing while the index has books is refused,
  so an unmounted drive can't wipe your tags.
- Settings is a dialog with pages down the left (Library, Cards, Flip-through, Appearance, Reader, Programs and apps, Data and maintenance) and a search box. Anything changed from its default has a small ↺ mark that puts it back, and each page can be reset on its own. Options that only matter while another is on (the flip-through button, Space, dimming) are dimmed while it is off. A new option is one entry in `SCHEMA` in `public/js/settings.js` plus its place in `TABS`; if it isn't placed it still shows, at the end of Appearance.
- The reader's toolbar has a gear (also `,`) that opens the same dialog with only the Flip-through, Appearance and Reader pages; changes apply to the open book straight away.
- A search also lists folders whose name or path matches, as folder cards beside the books and series (a folder already shown as a series card isn't repeated). The **Folders** button next to the file-type buttons (and the setting "Include matching folders in search results") leaves folders out, and the parts of a series then show as the separate files they are. Choosing a file type or a tag leaves folders out as well, since a folder is neither.
- **Listening on another address for one run:** `./shelf.sh native FILE --host 0.0.0.0` (or `./shelf.sh native FOLDER --host 0.0.0.0`) overrides the address for that run only. Nothing is saved, and a shelf file keeps its own "host". Use it with a pass key, since anyone who can reach the port can otherwise get in; the start-up check warns when there is none.
- **Phones and tablets.** The layout adapts below 680px: the reader toolbar is one row that fits (or scrolls), the sort/view bar wraps, the series panel stacks, and dialogs (settings included) use the whole width with each option's control under its name. Cards turn "simple" on touch screens: no 3D edges, tilt, shading, blur or motion, which is what makes a big library heavy on a phone. Settings > Cards > "Simple cards" picks Automatic (touch screens), Always or Never, and that choice is kept in the browser only, so the phone can stay light while the computer keeps every effect.
- **Who may change files.** Tags, lists, progress, bookmarks, highlights, notes, drawings and display settings work from any device that can sign in. Renaming, moving, trashing and restoring files, making folders, showing a file in the file manager, opening programs, docsessions and stopping Shelf are for the computer Shelf runs on only (a connection from the loopback address with no proxy in between; in Docker, from the bridge gateway, i.e. the host). Other devices don't see those buttons, and the server refuses the calls. To allow them from every device: `"remoteWrite": true` in the shelf file (`init ... --remote-write`), or for one run `./shelf.sh native FILE --remote-write` (also `SHELF_REMOTE_WRITE=1`, or `=0` to force it off). Behind a reverse proxy everything looks like the proxy; Shelf treats a request carrying forwarded headers as remote, so this stays safe but nothing is "local" through it.
- **Stopping a Shelf that runs without Docker** (`native`, or from a shelf file), without going back to its terminal: `./shelf.sh stop FILE` (or `./shelf.sh stop --name N` / `--data DIR` for one started with `native`), or the "Stop Shelf" button under Settings > Data and maintenance. `./shelf.sh status` says whether it runs. A running Shelf keeps one small file, `shelf.run`, in its own data folder (process, port and a random token, readable only by you); stopping asks it over localhost with that token, so nothing is stored anywhere else, an encrypted drive carries its own, and no one without access to the data folder can stop it. It is removed on exit; one left by a killed process is recognised as stale and cleaned up. Docker instances are unchanged (`./shelf.sh stop`), and the button isn't offered there since the container would just restart.
- Settings shows how much space the index and covers use.

## Using it

- **Folders** mirror the directory tree. "Subfolders" shows everything below the current folder.
  The sidebar list is A–Z by default; the clock button next to "Folders" (or Settings > Sorting) puts the
  folders you read most recently first (a folder counts as read when anything inside it, at any depth, was).
  Folders you never read stay at the bottom, A–Z. The choice is saved with the shelf.
- **Comic folders.** A comic (a *unit*) is a `.cbz` / `.zip`, or a folder of loose images (see below). A
  folder with two or more units directly inside is shown as one card (a stacked cover from its first
  unit, the folder's name, a ×N badge, "2 comics · 340 pages", "n read"); opening it lists its units
  alphabetically. Series and collections of one-shots are treated alike. A folder whose only content is a
  single unit (the layout Kavita requires) disappears from the listing and that comic is shown itself,
  **named after the folder** ("Mushishi", not "Official_Volume 1"). Opening it shows the same series page
  as a bigger series (Read / Continue, rename, trash); add a second volume and the volumes take their own names. Everything else stays an ordinary folder, and "Subfolders" shows the flat list. The
  card's menu can tag, or add to a reading list, all of its units at once. Settings > Library > "Folders
  with several comics as one card" turns this off.
- **Folders of loose images.** Manga kept as plain image files (jpg, png, webp, gif, avif, bmp) work too:
  a folder with three or more images directly inside, and no PDF / EPUB / CBZ next to them, is one comic
  named after the folder, read in natural order (`2.jpg` before `10.jpg`). Put each volume or chapter in
  its own folder, or put the images straight into the series folder. The images are never touched; a
  renamed or moved folder is recognised by its page list, so progress and tags stay. These comics can't be
  downloaded as one file or renamed from Shelf (rename the folder on disk).
- **Reading a series.** Open such a folder and the panel at the top has a **Read** button (**Continue**
  once you've started, **Read again** when everything is read). It opens the part you left off at (the
  last-read part if unfinished, otherwise the next unfinished one). In the reader the parts run on
  without a break: the next part is attached below as you approach the end of one, the previous part above
  you as you approach its start, each introduced by a small heading. The top bar shows "Part 3/12" with
  previous/next-part buttons (`<` `>` keys), and the thin progress line at the bottom is the progress
  through the *whole series*, with a tick where each part begins. Every part keeps its own reading
  progress (so the library, "continue" and the folder card keep working): reading a part to its end
  marks it finished; passing through one quickly (scrolling fast, jumping) saves nothing for it. The
  card and panel percentage counts pages across the whole series. Parts are ordered by file name
  (natural order: `v2` before `v10`).
- **Recently added** (sidebar) lists books Shelf first found in the last 7 / 30 / 90 days or year (your
  choice, saved). The date is when Shelf first indexed the file, not the file's modified date; the first
  scan of a library is the starting point and doesn't count; moving, renaming or editing a file keeps its
  original date. The same rules are written at the top of that page.
- **Names**: cards show the file name by default; Settings > "Show names from" switches to the
  title found inside the file. Sorting follows the choice. The browser tab title says what you are
  reading and on which page.
- **Series as one card.** Everywhere a book list is shown (all books, search, tags, recently read or added,
  "Subfolders"), the parts of a multi-part series (a folder with two or more comics) appear as **one card**
  that opens the series page; a search or tag filter shows how many of its parts matched. Reading lists
  always show the single files, since they are ordered file by file, and so does "Recently added", which is
  about each new file. Settings > Library > "Multi-part series
  as one card" turns it off everywhere.
- **Sort** includes **Random**: a shuffle that stays put: filters, opening a book and coming back, reloads and other
  devices all see the same order (its seed is a saved setting). Choosing Random again, or the shuffle button next to
  the sort menu, deals a new one. A series is shuffled as one.
- **Select** books (checkbox on hover, shift-click for ranges, Ctrl+A) then **Tag**, **Add to list**,
  **Open with** or **Rename…**. Type a new name to create a tag or list on the spot.
- **Rename** (card menu, Details, the selection bar, or "Rename parts…" on a series page). This is the
  narrow on purpose: the file stays in its folder and keeps its extension, nothing is ever
  overwritten, and it is refused in read-only mode. One book: type the new name. Several: find &
  replace (optionally a regular expression), clean-up (underscores or dots to spaces, remove
  `[bracketed]` tags, tidy spaces), letter case, and a name pattern with `{name}` `{n}` (a counter with
  start, step and digits) `{title}` `{author}` `{series}` `{folder}`, with a live preview of every file;
  untick files you want to leave alone. Every name is checked first (characters Windows-style
  drives reject, length, clashes with other books, with files not yet indexed, or within the batch)
  and if anything is wrong nothing is renamed. Swapping names works. The book keeps its identity, so tags,
  lists, reading progress and covers stay with it; a toast offers **Undo** afterwards.
- **Scroll position** is remembered per page: open a book and come back (the browser's Back, the reader's Back
  button or Esc) or reload, and the library is where you left it. Visiting a page afresh (a sidebar link, say)
  starts at the top.
- **Search** (press `/`) matches title, author, series, file name, path and tag names. It stays where you are: inside a
  folder it searches that folder and everything below it, in a reading list or "recently read" only those books, and in
  all books it keeps your tag and format filters. Inside a folder or list a line under the title says so and offers **Search the whole library** (at the top of the library there is nothing wider, so no line).
  Going to another place from the sidebar empties the box.
- **Reading lists** keep a manual order; drag cards to reorder. "Open list with…" in a list's header
  sends the whole list, in order, to one of your programs. To fill a list: type in the field at the top of its
  page (results can be picked with the mouse or Enter, several in a row; a pasted link or path works too),
  or drag books in: cards from any page or tab, a book's link, files from your desktop (matched to the library
  by name and size), or a folder path. Dropped on a card they land there; dropped on a list in the sidebar they
  are added to it. A card's ✕ button, its menu, or Delete on a selection removes books from the list (the files
  are untouched). "Copy this list" in the list's ⋯ menu makes an independent copy.
- **Sidebar order**: Settings > Appearance reorders Browse, Folders, Reading lists (with Sessions folded under
  it) and Tags.
- **Open with your own programs** (Settings > Programs): two separate sets, one for books (the
  "Open with" menu on books and selections) and one for reading lists ("Open list with…"). Give each a
  name and a command, for example
  `okular {file}` or `zathura {files}`. `{file}` is the book, `{files}` every selected book or a whole
  reading list (one argument each), `{dir}` its folder, `{name}` its file name; with none of those the
  path is appended. `{page}` is the page to open at (1-based): where you stopped reading, or 1, or, when
  you use the program button in the reader's toolbar, the page you are on (`{page0}` counts from 0).
  Viewers differ in how they take a page, so write it the way yours wants: `qpdfview {file}#{page}`,
  `okular --page {page} {file}`, `zathura -P {page} {file}`, `evince --page-index={page} {file}`.
  For several books at once `{files:TEXT}` makes one argument per book with TEXT filled in for each, so
  every book gets its own page: `qpdfview {files:{file}#{page}}`. `{page}` is always where the library says you
  stopped; for an EPUB (which has no fixed pages) it is the page count the viewer and reader share, so a program may paginate
  differently. Presets for Okular and qpdfview (plain, at a page, and as tabs) are in the program form; the
  `#page=N` form for Okular is from its documentation and depends on the version. Quotes work, pipes and `&&` don't (no shell is involved, which is why a strange
  file name can't do anything funny): point the command at your own script for anything fancy.
  A container can't start apps on your desktop by itself, so with Docker `./shelf.sh start` also runs
  a tiny helper on the host (`tools/shelf-opener.py`, Python 3, listens on a private unix socket
  that only your user can open, and only launches the commands you saved in Settings). After a reboot
  `./shelf.sh start` (or `./shelf.sh opener`) brings it back. Settings > Programs says whether it is
  reachable. Running natively needs no helper.
- **Rename a folder** (the ⋯ on a folder or series card, or the ⋯ in the header while you are inside one).
  Same place, new name; everything in it keeps its tags, lists and progress. Names starting with a dot are
  refused (the scan skips those), as are existing names.
- **Move** (card menu "Move to…", the selection bar, or "Move folder to…" on a folder or series card): pick a folder
  in a tree (one you made with "New folder" counts) and the books, comics made of loose images or whole folders go
  there, keeping their names, so a series keeps its layout (move its folder, and its volumes go together). Like
  renaming it is narrow: only into a folder that exists, nothing overwritten (a name already taken there is skipped
  and listed), nothing copied or erased (a folder on another drive is refused, since a move there would be a copy),
  a folder can't go into itself, and it is refused in read-only mode or while a scan runs. A book keeps its
  identity (tags, lists, progress, bookmarks, covers stay). Moving and making folders are only for the computer
  Shelf runs on unless remote writing is switched on (see "Who may change files").
- **New folder**: the button next to the ⋯ in the header makes a folder inside the one you are looking at (or at
  the top of the library). Empty folders show in the sidebar and as cards like any other, so you can move things
  into them right away.
- **Drag and drop**: drag books (or the selection) or a folder card onto a folder in the sidebar, onto a folder or
  series card, or onto "Library root", and they move there (a drop onto a reading list still adds to the list).
- **Undo**: every move says "Moved N items" with an **Undo** button that puts them back where they came from.
- **Show in file manager** (book menu, also on folder cards and in a folder's ⋯ menu): opens your file manager with
  the file (or the folder) selected in its place. By default it asks the desktop's file-manager service (Linux),
  `open -R` (Mac) or Explorer (Windows), falling back to opening the folder; under Settings > Library > Files you can
  set your own command with the placeholders `{file}` `{dir}` `{name}` `{uri}` (for example
  `nautilus --select {file}`, `dolphin --select {file}`, `thunar {dir}`). No shell is involved (see "Open with").
  Only for the computer Shelf runs on, and only that computer can change the command; in Docker it goes through the
  desktop helper, like "Open with". It changes nothing in your library, so it also works in read-only mode.
- **Delete = move to the trash.** "Move to trash…" (book or folder menus, the selection bar) moves the item into
  a `.shelf-trash` folder inside your library, under a dated sub-folder that keeps its original path
  (`.shelf-trash/2026-11-12_21-05-00-ab12/manga/Series/Vol 1.cbz`). Nothing is erased, and the scan
  skips the trash. **Settings > Trash > "Open the trash…"** lists what is in there (a folder is one item, with its
  file count and size; a book shows its title) and puts items back: one with **Put back**, several with the
  checkboxes and "Put back selected". An item goes back to its original path (the folders are made again if they are gone), the
  library is rescanned, and the book is recognised by its content, so its tags, lists, progress and bookmarks are
  there again. Nothing is overwritten: if something is already at the old place, that item says so and stays in the
  trash until it is moved. Shelf never empties the trash (empty it yourself, by deleting the `.shelf-trash` folder, when you want the space); the only
  thing it removes there is the dated sub-folder that putting back leaves empty. What was trashed is also noted in the database (`trash_items`: the dated folder and the original path), so
  a folder shows as one item; items trashed by an older version, which weren't noted, are listed file by file. You can still move things back by hand. Trashing books leaves their
  folder in place, even if it ends up empty (delete it yourself, or use "Move folder to trash…"). Trashing and
  putting back are refused in read-only mode.
- **Export data** (Settings > Storage & backup): a readable JSON file with your tags (colours, counts),
  reading lists in order, per-book tags/lists/progress, programs, display settings and the book index.
  (Progress for EPUBs is the section, the position inside it, and the fraction of the whole book.)
  Books carry path and content fingerprint. It is for reading, diffing and moving data around; the
  backup is for restoring. A PDF's highlights, notes and drawings aren't in it (they are in the PDFs); an EPUB's are.
- **Settings** (gear at the bottom of the sidebar, or press `,`) controls layout, card size, cover fit, what each card shows, theme, accent
  colour, UI size, reader widths and EPUB text. It all lives in one table in `public/js/settings.js`.
- **How a book card looks.** The cover has a creased spine with a catch of light, and behind it the book is a real
  solid: paper edges on the right, top and bottom and a spine in the cover's own colour on the left, all drawn in 3D
  so they turn when you tilt it. The book is thicker the more pages it has, on a smooth log scale (each doubling counts the same, so 600 and 1,500
  pages differ: about 9 px of page edge at 100 pages, 13 px at 320, 15 px at 600, 18 px at 1,500 on a 170 px card), and
  so is its bound region: a thin booklet has a narrow crease, a fat book a wide one with a second groove where the
  cover hinges. Books with no page count count as medium. Only books on or near the screen are drawn as solids, which keeps scrolling light in big libraries; turning
  "Page edges" off makes it lighter still. Reading progress
  is a bookmark ribbon hanging from the top edge, longer the further you are into the book; a finished book gets
  a short greyed ribbon with a tick. When the pointer is over a cover it lifts and the view of it shifts with the pointer, as if you moved your head: the cover
  stays true and the side that turns away from the pointer hides its face while the opposite side comes forward (page
  edges when the pointer is on the left, the spine when it is on the right, bottom edge when it is high, top edge when it
  is low), with a small lean and a little shading, darker on the side turning away and lighter on the side coming forward.
  The motion eases in when the pointer arrives and out when it leaves. At rest the page edges and top show. Tilt also
  stays off for touch screens, the list layout and "reduce motion". It is all drawing; nothing is written to a book.
- **Card effects** (Settings > Card effects). Each effect that costs graphics work can be switched off on its own:
  books as solids (page edges, spine and thickness, the heaviest), spine colour sampled from the cover, pointer
  tilt, tilt shading, cover shadow, blurred badges, ribbon shadow, and card transitions. The flip-through viewer (below)
  has three switches of its own: the viewer itself, its button on covers, and Space. The progress style
  (ribbon, bar, or only on hover) is in Settings > Library. If scrolling or hovering feels heavy on a big library or an
  older machine, start with "Books as solids", then tilt.
- **Flip through a book from its card.** Hover a PDF, EPUB or comic card and press the pages button on the cover (or use
  "Flip through" in the card's menu, or press Space while the pointer is on the book) to leaf through it without opening the reader. The book lifts out of the shelf into
  a large one in front of it (the shelf dims behind, and the card's own cover stays where it was). It is a whole book: a
  closed hardcover whose cloth is the colour of the card's spine (the average of the cover, deepened so it reads as cloth; a book without a colour gets a steady one from its name) and whose board swings open to a two-page spread with the fold drawn as in the reader's two-page mode (a hairline and a soft shadow either side), a stack of paper edge on each side (left the pages you have read, right the ones still to come, each as thick
  as that many pages, and the whole book as thick as its page count, like the card), the endpaper inside the covers (paper tinted from the cloth, with a faint woven pattern and a border of the cloth), and
  pages that turn as double-sided leaves hinged at the spine. The cover swings open straight onto the spread of the page you stopped on (the pages go with it in one sweep; closing and a page jump do the same, so nothing jumps). `→` `←`
  (`Space`, a click on the right or left page, a swipe, the mouse wheel or a sideways trackpad swipe) turn a spread; `Home`/`End` jump to the first and last. The only things beside the book are a faint bar under it (it brightens when the pointer
  is on it): **n / total**, where n (the page, or the pair on show) can be clicked and a page number typed to go there (Enter goes, Esc puts it back), a ribbon button for bookmarks (`B` adds or removes one on the page; the list works as in the reader), a flag button that stores the page you are on as your reading progress (only when you press it; nothing is saved otherwise), an
  arrow button that opens the reader at this page, and a close button. The book can be resized: drag the grip at the end of the bar (double-click it to reset), or press `+`, `-` and `0`; the size is remembered. `Enter` or the arrow button carries on in the reader at the right-hand page; `Esc`, the close
  button or a click on the dimmed shelf shuts the book and puts it back. Pages are drawn on the server one at a time, at
  the size they are shown, and kept in a small cache, so nothing is saved or written, and your reading position is not
  changed unless you press the flag button (the ribbon next to it is for bookmarks). **PDFs: select, highlight and note right in the viewer.** Drag along the text to select it (a plain click or tap on the words still turns the page; a mouse drag along text selects instead of swiping, so swipe from the margin; touch swipes turn as before). A small dark pill appears with the five colours, a note button and copy (`H` highlights the selection in the last colour); clicking an existing highlight shows its note and lets you change its colour, add or edit the note, copy it or remove it (a note asks for a second click before it goes). These are the very same annotations the reader uses, written inside the PDF by the same routes (so Okular, Evince and friends show them, and the reader shows what you do here, and the other way round); drawings made with the pen in the reader are shown but drawn and erased only there. The pictures are drawn without annotations and the viewer draws them on top, so a change shows at once. The selectable text comes from the server (`/api/books/:id/peek/:n/text`: the words of a page and where they are); a scanned PDF with no text layer has nothing to select. Comics have no text, so no selection. Pages are laid out left to right (a right-to-left manga reads in the other direction, which this doesn't
  mirror). PDFs and EPUBs over 120 MB can't be flipped. **EPUBs** are laid out into paperback-shaped pages by the server for this (mupdf, about 420 x 620 pt at 12 pt type, kept in memory
  while you flip), so the viewer has real pages. Their text can be selected, copied, highlighted and annotated (see "EPUB highlights and notes"). The reader shows the very same page numbers and total (no "~"): the server works out where each page starts in the book's text (`src/epubpages.ts`: the text of every page against the text of every section, cached in `data/epubpages/`) and the page count of the book, on the card too, is that count once it is known. A page in the viewer is therefore an exact spot in the reader and the other way round. Working it out reads the whole book once, a few pages at a time with the server free to answer in between (a 3,000-page book takes several seconds, then it is kept); if that goes wrong, the pages are spread evenly instead: the viewer's page total is still the one the reader and the card show (marked "~" there, since where each page starts is then only roughly known), and highlights are not shown on the viewer's pages for that book. It tries for the exact table again after ten minutes. On a very large book mupdf can count a few more pages at the end than it will hand out; when reading the pages meets that, the real last page becomes the count (one line on the console says so) for the table, the viewer and the card alike. mupdf's HTML engine is narrower than a browser's, so for the pages only (the file is never touched) the server first makes a corrected copy in memory (`src/epubmend.ts`): a picture wrapped in inline SVG (how Calibre and Sigil write a cover page) becomes a plain image, root-relative paths (`/OEBPS/images/cover.jpg`) become relative, and WebP, AVIF and SVG pictures are converted to PNG. Without that these showed as the text "[image]". Fonts get the same treatment: most publishers scramble the first kilobyte of an embedded font (listed in `META-INF/encryption.xml`; readers undo it, mupdf doesn't), so the page fell back to a built-in font with none of the letters of a transliterated Sanskrit or Pali text and showed ṇ ṣ ḥ ṃ as empty boxes. The copy has them unscrambled (both the IDPF and the Adobe way; anything that is real DRM is left alone). Other things mupdf stumbles on in the corrected copy (never in your file): a stylesheet, picture or font referred to under other capitals than the file has (`Styles/` for `styles/`); a stylesheet missing the `;` between two declarations; `epub:type` rules such as "hide the page-list nav" (mupdf has no namespaced attribute selectors, so they become class rules); a font that is really a WOFF; and a scrambled font whose key is the book's other identifier. What mupdf still complains about (a font that isn't in the book, a CSS rule it doesn't know) is left off the console, since it changes nothing; `SHELF_DEBUG_MUPDF=1` shows it all.

Letters that a book's fonts don't really have (many embedded fonts are partial, and a browser quietly borrows the missing letters from a system font, which is why the reader never showed the problem; mupdf can also pick a glyph-less box instead of a missing one) are set in a stand-in font: in the corrected copy, runs of such letters (ṇ ṣ ś ā and combining marks) are wrapped in a span that uses a font embedded in the copy: one already on the computer when there is a good one (Liberation, Noto, FreeSerif or DejaVu, and only if its character table has every one of the letters: an older Liberation, for one, lacks ṇ ṅ ṣ and would draw them as boxes), otherwise the one that comes with Shelf in `fonts/` (DejaVu Serif cut down to Latin, Greek and Cyrillic, about 500 KB; its licence is in that folder), so it works the same wherever Shelf runs and the rest of the text keeps its own look. Nothing is downloaded. A book whose text has such letters and gives its text no font at all is also set entirely in that font (found by scanning its pages, which is skipped for a page file over 96 MB). Where you were is found from how far through
  the book you are: the viewer opens there, the flag button saves your place that way (the reader finds the section and the spot), and the open button takes the reader to the same point.
  Settings > Card effects turns the viewer off, hides its button on covers (it stays in the card menu, and on Space) or
  stops Space from opening it. How dark the shelf goes behind the book is a setting too (Settings > Card effects, 0–95 %, default 66; lower it to see more of the shelf, raise it for more contrast with the book). Page-turn speed is a setting (Settings > Card effects, 50–200 %; it applies to the reader's flip too). The shade in the crease and on the page the leaf is landing on follows the leaf frame by frame (nothing at rest, most while it stands upright), and the cover's back is drawn as the whole left half of the book (cloth board, the edge of the pages, the bottom of the block), so when it lands nothing is added or moves. A turning leaf is two plain pages hinged at the spine, swung by a script on one clock (shared with the reader's flip, `public/js/leaf.js`) (the page being left goes from flat to edge-on, then the page arriving goes from edge-on to flat on the other side), so it does not depend on how a particular browser handles the back of a 3D plane or animated visibility.
- **Work done once.** A cover's spine colour (its average colour) is worked out on the server when the cover is first
  made and kept in the data folder's database (table `cover_colour`; nothing in the library), so the shelf gets it with the book
  list instead of every card reading the picture's pixels each time it is drawn. It is dropped and made again when a cover is
  rebuilt or replaced. While a book has no colour yet the page measures it once and remembers it until the next load. The
  tilt measures a book once per visit rather than on every mouse move.
- **Reader**: continuous vertical scroll by default, or **one page at a time (horizontal)** for PDFs and
  comics: the `M` key or the button in the top bar switches, and Settings sets the default for PDFs and
  comics separately. Each page is fitted to the window and the pages sit side by side, so you can swipe
  on a touch screen; `←` `→`, space, `PageDown`/`PageUp`, `Home`/`End`, or a click on the left or right
  third of the page turn it (the middle third still shows or hides the top bar). For comics there is a
  **LTR / RTL** button (`D`) for manga that read right to left: pages, arrow keys and click zones all flip.
  **Reading progress bar** (Settings > Reader, on by default) is the thin line along the bottom of the reader; turn it off if you would rather not see it.
  **Animate page turns** (Settings > Reader) is **Slide**, **Flip** or **Off** (an older on/off setting becomes Slide/Off). Flip is the viewer's leaf, for the two-pages-side-by-side layout of PDFs and comics going left to right: pressing a key or clicking turns a leaf over the spread (any distance, forward or back; quick presses queue). In this mode the spreads are drawn as the viewer's book: a cloth board under the pages (in the book's own colour), stacks of paper beside them that are thicker on the side you still have to read, and the bottom edge of the block; the pages are a little smaller to leave room for it. The pieces and the cloth colour are shared with the viewer (`bookdecor.js`). When you turn, the reader's own pages stay where they are and a small overlay carries just the leaf and the page it uncovers, using the server's page pictures (so those pages need not be drawn yet); the stacks change thickness as the paper moves from one side to the other, and when the leaf lands the reader moves unseen to the new spread. The cover, which stands alone in the middle of the window when the first page is set to be a cover, opens the way the viewer's cover does: it is the leaf, hinged at its own left edge, and the whole book (cloth, stacks and all) slides across and changes size as it turns until the spine is in the middle, with page 2 on the cover's back, framed by the cloth and the paper block like the viewer's, and page 3 uncovered (and the reverse closes it onto the lone cover). The crease and the shadows under the leaf are the reader's own, so nothing pops when it lands. Everything else (one page at a time, right-to-left, a lone last page, a part of a series that is being shown with its neighbours, a page whose picture does not arrive in time, reduced-motion) slides as before; a swipe with a finger always slides. Highlights on the pages are not on the leaf while it turns.
  Turning past the end of a part of a series opens the next part (and back from the start, the
  previous one). **Two pages side by side** (`S`, the book button in the top bar, or Settings > Reader) works
  in both modes for PDFs and comics: in scroll the pair shares the page width, in one-page-at-a-time mode a
  turn moves a whole spread. The first page stays alone (a cover; Settings can pair from page 1 instead), a
  page wider than tall (a double-page spread in one image) stays whole, and the others pair in order. The
  counter reads "2–3 / 120" and the saved position is the first page of the pair. With RTL the first page of a
  pair is on the right. EPUBs always scroll. The reader's background follows your theme (Settings > "Reader
  background" has fixed colours too). Click (or tap) in the middle of the page to hide or show the top bar; it
  stays as you left it. Keys: `+` `-` width, `0` fit window, `n` notes panel, `p` pen, `Ctrl+Z` /
  `Ctrl+Shift+Z` undo and redo, `i` file info, `Esc` back, `f` fullscreen; `g` or a click on the page box, then a page number, to jump. Progress is
  saved and resumed automatically, to the spot within the page (PDF, CBZ) or section (EPUB), not just the page.
  A small page counter sits in the bottom-right corner (it stays when the toolbar is hidden). In a series the
  toolbar says "Part 2/5" with the part's name under it, and the break between parts in continuous scroll reads
  "Part 2 of 5" with the name below; with the toolbar hidden, a brief note names the part you crossed into.
  **Search in the book** (PDFs and EPUBs; `Ctrl+F` or `/`, or the magnifier in the top bar): the browser's own
  find only sees what is drawn, and the readers draw only the pages or sections near you, so Shelf searches the
  whole text itself. Matches are listed with where they are ("p. 12", "Section 3") and the words around them,
  the first one from where you are reading is selected, `Enter` / `Shift+Enter` step through (wrapping round),
  clicking a result jumps to it, and the hits are highlighted on the page, the current one stronger. Several
  words match in order across line breaks; **Aa** matches case; at most 500 matches are listed (it says when
  there are more); `Esc` closes it and clears the highlights. Scanned PDFs without a text layer have nothing to
  find. In an EPUB a jump from search offers the Back button. Comics are pictures, so they have no search.
  Page turns in "one page at a time" mode glide; Settings > Reader > "Animate page turns" turns that off.
  **Bookmarks:** any number per book. The ribbon button in the toolbar (or `B`, which adds a bookmark at the page you are on, or removes the one that is there) opens the list: click one to go there, the pencil
  names it, the cross removes it (with Undo), and "Add here" adds one. A PDF or comic bookmark is a page (and, when scrolling, how far down); an EPUB's is the section, the spot in it and how far through the book it is, so the
  reader and the flip-through viewer, which page an EPUB differently, both find it. They are kept in Shelf's database (table `bookmarks`), never in the book: this is not an annotation, so the file is not touched, it works in
  read-only mode and for EPUBs and comics, and they follow a renamed or moved book, a merge of a missing one, and a trash and put back. They are in Export data too. (The viewer's flag button, which sets your reading *progress*, is a different thing from a bookmark.)
  EPUB-only keys: `t` contents, `[` `]` smaller/larger text, `←` `→` previous/next section. The (i) button shows everything about the file: location (copyable),
  size, dates, pages, tags, reading lists, progress, number of annotations, fingerprint and, for PDFs,
  version, producer and page size.

## Highlights, notes and drawings

PDFs only. Three tools, all in the reader's top bar:

- **Highlight**: select text and pick a colour (or press `h` for your last colour); "Highlight + note"
  adds text. Click a highlight to edit its note, recolour or delete it.
- **Note** (note icon with a plus): click anywhere on a page to put a sticky note there. It needs no
  text selection, so it works on scanned pages too.
- **Pen** (`p`): draw freehand with a few colours and three thicknesses. Strokes are saved as one
  drawing per pause (or when you press Done / Esc / leave the page); Undo removes the last stroke or
  the last saved drawing. Click a drawing later to recolour or delete it. It is a basic pen on
  purpose: no eraser, shapes or pressure.

**Undo / redo** (the arrows in the top bar, `Ctrl+Z`, `Ctrl+Shift+Z` or `Ctrl+Y`) cover every change above:
adding, editing, recolouring and deleting. Each step is a real edit of the PDF; undoing a delete writes
the annotation back. While drawing, Undo first takes back unsaved strokes one at a time. The history
lasts for the visit to the book.

The panel (`n`) lists everything and "Copy all" gives highlights and notes as Markdown.

They are written into the PDF itself as ordinary PDF annotations, the way Okular or Evince do it,
so those programs (and phones, Acrobat, and so on) show and edit the same ones. Nothing is kept in
Shelf's database. How it writes, because this is the only place Shelf touches your files:

- It **appends** an incremental update; the original bytes stay exactly as they were. Before
  replacing the file it checks the new file starts with the old one byte for byte, still opens with
  the same page count, and that nobody changed the file meanwhile. Then it writes a temp file next to
  it and renames it over the original (atomic). Any failed check changes nothing.
- It refuses to write to PDFs that are encrypted or have a damaged structure (they'd need a full
  rewrite, which Shelf won't do to your files).
- Saving changes the file's size and fingerprint. Shelf updates its index at once, so tags, lists and
  progress stay attached. If you annotate in another program, Shelf treats it like any edit of a file.
- Annotation types made elsewhere that Shelf doesn't know (text boxes, stamps, shapes) are left untouched
  in the file but aren't drawn in Shelf's reader.
- Comics have no standard place for annotations, so they don't get this. EPUBs have none either, so theirs are kept in Shelf's database instead (next section).
- The library folder must be writable by the user running Shelf. `--readonly` / `SHELF_READONLY=1`
  turns saving off (existing highlights are still shown).
- **EPUB highlights and notes** work the same way to use: select text in the reader (or in the flip-through viewer), pick a colour or "Highlight + note", click one to edit, recolour or delete it (Undo in the reader), `n` opens the list with Copy all. A note shows as a dotted underline in the reader and a pin in the viewer. The difference is where they live: **in Shelf's database (table `epub_notes`), never in the book**, so they are not in the file if you open it in another program, and they follow the book if it is renamed or moved. Each one is the words it covers, a little text around them, which section it is in and where, and how far through the book it starts. If the book's text changes, it is found again by those words; one whose words are gone stays in the list marked "text not found". The reader paints them with the browser's CSS Custom Highlight API (so the book's own markup is never touched); the viewer finds the same words on its pages. Both read the same list, so a highlight made in one shows in the other. They are included in Export data.
- No cross-book "all my notes" page yet: it would mean opening every PDF to look for annotations.

## How tags survive moving files

Shelf never writes an ID into your books. What it remembers (tags, reading lists, progress, covers, your
programs) lives in its own database, `shelf.db`, one entry per book holding the book's path and a
**fingerprint**. The same explanation is in the app (Settings > Library, File info and the Missing books
list: "How does Shelf recognise a book?").

- **Fingerprint** = SHA-1 of the file size plus three 64 KB samples (start, middle, end; whole file up to
  192 KB; for a folder of loose images, of the image names and sizes). It follows the *content*, so any
  edit changes it, including annotations saved by another program. It recognises a file only while that
  file is unchanged.
- **Moved or renamed, content untouched**: at each scan, a vanished path and a new file with the same
  fingerprint and size are the same book, and everything attached follows. This is the only automatic match.
- **Edited in place** (same path): the size or time changed, so Shelf refreshes the fingerprint and keeps
  the book. This is how annotations from Okular, qpdfview or Shelf itself leave the identity alone.
- **Moved or renamed *and* edited before the next scan**: nothing about the content still matches, so the
  new file looks like a new book and the old entry shows as missing. Settings > Library > Missing books
  lists those with suggestions (same PDF ID, same title and page count, same file name or size). You
  confirm with **Merge**, which moves tags, list places and reading progress to the present book and drops
  the missing entry (a list that already holds the present book keeps its own place; progress is copied only if
  the present book has none; nothing is overwritten). **Find…** searches the whole library by hand for a
  book with no suggestions.
- **PDF ID**: most PDFs carry a permanent document ID in their own trailer (`/ID`), put there by the program
  that made them and kept by viewers when they add annotations. Shelf reads it (never writes it), stores it
  and uses it only to rank suggestions; it never merges anything by itself. PDFs without one fall back to
  title, page count, name and size.
- Why no ID stamped into the files: that would mean modifying every book in the library (times, hashes,
  sync and backup churn, read-only drives), and only some formats have a place for it. Annotations are the
  one thing Shelf writes into a PDF, and only when you make one.
- Titles, authors and page counts come from the file (PDF info, EPUB metadata, `ComicInfo.xml`) or the file
  name. They are display and suggestions only.

Limits:

- **Identical duplicate files** share a fingerprint. They are tracked as separate books, but if you delete
  one and move the other in the same scan, the tags may attach to either.
- A "Save as" copy with annotations next to the original is simply another book.

## Formats

| Format          | Browse / tag / search | Cover | Metadata                       | Reader | Notes |
|-----------------|:---------------------:|:-----:|--------------------------------|:------:|:-----:|
| PDF             | yes | page 1 | title, author, pages (poppler) | yes (pdf.js) | yes |
| CBZ / ZIP of images, or a folder of images | yes | first page | `ComicInfo.xml` if present; pages | yes | no |
| EPUB            | yes | cover image | title, author, series (Calibre/EPUB3), estimated pages | yes (own, see below) | no |

Progress stores the page plus how far down it you were (measured at a reading line 35% down the window).
Reopening scrolls to that spot; a book saved by an older version, or opened with `?page=N`, opens at the page top.

Junk metadata such as "Microsoft Word - foo.docx" is ignored and the filename used instead. A `.zip`
(any case: `.ZIP`, `.Cbz`) is treated exactly like a `.cbz`; one with no images is not indexed. Images may sit in subfolders inside the archive. Pages in comics sort naturally (`page2` before `page10`). Rotated and
cropped PDF pages are laid out correctly, including their selectable text.

### The EPUB reader

Continuous scroll through the whole book by default, or one page at a time (**M**, the mode button, or Settings >
"Book (EPUB) reading mode"). Each section (chapter file) is shown in
its own sandboxed frame and loaded only when you get near it, so large books open quickly.

- Contents (EPUB3 nav or EPUB2 NCX) in a side panel (`t`); internal links, footnotes and cross-references
  work, with a Back button after a link jump. External links open in a new tab.
- Text size, line spacing and font (serif, sans, or the book's own) from the **Aa** button or `[` `]`; text
  width like the other readers. Colours follow your theme and "reader background" (the book's own text
  and background colours are overridden so dark mode stays readable).
- **Go to a page**: the page box in the top bar holds the estimated page; type a number, or a percentage
  (`45%`), and press Enter (`G` focuses the box). A Back button returns you to where you were.
- Progress is the section plus how far into it, so reopening lands where you stopped. **Pages are an
  estimate**: the amount of text divided by about 1800 characters (a paperback page; a section made of a
  picture counts as one page), counted once when the book is scanned. Cards show "~312 p" (bottom-right of the cover; Settings > Library > "Page count" hides it or shows it only on hover), the reader's corner
  counter shows the percentage while the page box in the top bar holds the estimated page, and the progress bar is the fraction of the book by text, not by sections.
- **Scripts in books never run**, nothing loads from outside the book, and the frames can't submit forms or
  open windows (sandbox plus a strict Content-Security-Policy on every file served from inside an EPUB).
- Sloppy XHTML that isn't well-formed XML is shown through the forgiving HTML parser instead.
- **Flip mode**: the text is set in columns and each screen is one sheet. Turn with ← →, Space / Shift+Space, PageUp/Down,
  the mouse wheel (one turn per flick), a swipe, or a click on the outer thirds of the screen (the middle third shows
  or hides the bar); Home/End go to the ends. Switching modes, resizing the window or changing the text size keeps
  your place. Left to right only; the page numbers are the same estimate as in scroll mode.
- Not there yet: two-page mode, right-to-left flip, fixed-layout books (shown as
  flowing text), DRM-protected books (can't be read at all).

## Sessions (docsessions)

Shelf can show, import and edit the sessions of the separate **docsessions** program (a set of documents
that open together in a PDF viewer such as okular). It is optional and native-only: Docker can't reach a
viewer on your desktop. Turn it on by telling Shelf how to run docsessions' command line:

```bash
SHELF_SESSIONS="/path/to/docsessions/start.sh" ./shelf.sh start
./shelf.sh start --sessions "~/docsessions/start.sh"      # same thing, per run
```

In a shelf file it is the `"sessions"` key (a string, or an array like `["python3", "x.py"]`). Without it,
none of this appears. If the program can't be found Shelf says so in the sidebar instead of failing.

- **Shelf never reads or writes session files itself.** It only calls `docsessions <command> --json`
  (list, create, add, remove, move-file, rename, delete, open, restart, close) and passes `--expect-rev`
  on every edit, so a change made elsewhere in the meantime is reported as a conflict, not overwritten.
- The sidebar gets a **Sessions** section; a session page lists its documents in order, with state
  (not open / starting / open), **Open**, **Restart**, **Close**, move up/down, remove, rename, delete.
- **Matching.** Session files are absolute paths; Shelf finds them in the library by exact path first,
  then by the end of the path (folder + file name, then file name alone) when the library has moved or
  lives on another mount. A document that matches nothing is shown by its path as "Not in this library"
  and is left alone.
- **Add to session** is in a book's menu and in the selection bar; you can also type a new session name.
  Only PDF, EPUB and CBZ files can be sent. Loose-image comic folders are skipped and counted in the message.
- **Viewers.** The list of viewers (Okular, qpdfview…) comes from `docsessions list --json`; Shelf offers the
  installed ones. The arrow next to "Open in …" on a session page, on a reading list's page and in a list's menu
  picks the viewer. Choosing one switches the session to it for good (docsessions' rule) and is refused with
  docsessions' own message if the viewer can't open one of the documents (an EPUB in qpdfview, say).
- **Reading lists and sessions.** "Import linked" makes a reading list from the session's matched books and ties
  the two together; "Import a copy" (and "Copy this list" on any list) makes an independent list. A tied pair is
  marked with a link badge in the sidebar and a bar on both pages: *Update list from session* replaces the list
  with the session's documents; *Update session from list* adds the list's books to the session and drops those
  the list no longer has (when the session isn't open; documents Shelf doesn't know are always kept; the order
  is not forced). *Unlink* keeps both. They are never changed behind your back. "Open in …" on a list creates the
  session the first time, then updates the tied one before opening it.
- **Turning it on and off.** docsessions is an external app: Settings has a switch for it. Off hides every
  trace of it (sidebar, menus, badges) and refuses its routes; links are kept and wake up when it is on again.
  Without the command configured, the switch isn't offered.
- **Staying current.** Whether a session is open is refreshed in the background: every 4 s while a session or
  reading-list page is showing (2 s while one is starting), every 15 s elsewhere, never while the tab is
  hidden, and the screen only redraws when something actually changed. Each refresh is one
  `docsessions list` call.
- **While a session is open** its documents follow the viewer: adding is allowed and goes into a queue that
  applies on Restart; removing or moving an open document and deleting the session are refused (docsessions'
  rule). Documents whose file doesn't exist yet are listed under "Waiting for the file".
- Session edits are not library writes, so `--readonly` doesn't block them.
- The session's own `index` (the page/document the viewer was on) is ignored; Shelf's reading progress is its own.

## Not built yet

CBR/RAR, a paged mode for EPUB, reading series of PDFs or EPUBs straight through, smart lists,
metadata editing, a file watcher, per-user accounts.

## Layout

```
src/config.ts   paths, ports, formats        src/scanner.ts  walk, fingerprint, moves, cleanup trigger
src/db.ts       SQLite (node:sqlite)               src/meta.ts     PDF / EPUB / CBZ metadata
src/zip.ts      single entries from zips     src/covers.ts   lazy cover cache (by fingerprint)
src/shelffile.ts shelf-file checks (+ shelfcli.ts)   src/auth.ts  pass key login
src/epub.ts     EPUB structure/resources     public/js/epubreader.js  EPUB reader
src/rename.ts   checked, undoable renames    public/js/rename.js      rename dialogs
src/move.ts     moving books and folders      public/js/move.js        "Move to…" folder picker
src/pdfnotes.ts highlights/notes inside PDFs src/launch.ts   "Open with" (no shell, argv only)
src/hygiene.ts  orphan cleanup, storage stats  src/peek.ts   single pages for flip-through on cards (src/epubmend.ts: in-memory EPUB fixes)
src/server.ts   REST API + static files
tools/          shelf-opener.py (host helper for Docker)
public/         no-build frontend (plain ES modules): library.js, reader.js, annotations.js, ...
```

The frontend only talks to the REST API in `src/server.ts`, so the backend could be rewritten in
another language later without touching the UI (the PDF writing is the part that would need a
substitute for mupdf).

## Safety notes

Shelf writes to your library in exactly these cases, all only when you ask and never in read-only mode:
saving highlights, notes and drawings into a PDF; renaming a book file or a folder (same place, no
overwriting); and moving books or folders into the `.shelf-trash` folder inside the library. It never copies
books and never erases anything.

By default it binds to localhost; with a pass key it can be opened to your network (see "Pass key").
Cross-origin write requests (e.g. from a web
page you have open) are rejected, as are requests with an unexpected Host header (DNS rebinding).
"Open with" only ever runs commands you saved in Settings, never anything supplied by a request.
Don't expose the port beyond a network you trust: the pass key is a gate, not a hardened login, and without
HTTPS it travels in the clear.

## Look

Covers stand on a shelf and their titles sit on its lip (grid view); the accent is brass, and the Accent colour
setting still changes it (text on it switches between dark and light by itself). Titles and headings are set in
Literata, the interface in Atkinson Hyperlegible Next. Both fonts are bundled in `public/fonts` (SIL Open Font
License, texts alongside), so nothing is loaded from outside, which matters for an encrypted instance.

In the reader the top bar follows the theme and groups its tools; the page sits on a slightly darker "desk"
(Settings > Reader background still overrides it). Two pages side by side are drawn as an open book: a shadow in
the gutter and the edge of the page block on the outside. EPUBs are set in Literata (or Atkinson Hyperlegible
Next with the Sans option); "The book's own" leaves the book's fonts alone.

In scroll mode PDFs get a small page number on the desk beside each page (Settings > "Scrolling: page numbers between pages" turns
them off) and extra space between rows and spreads, so two-page spreads stacked down the screen read as separate
openings. The two stacks of pages beside an open book follow how many pages are on each side: nothing behind you on the first
page, most of the volume on the left by page 40 (or a fifth of a short book) while the right stack stays a little thicker until
you pass the middle, and by the last spread the unread side is
flat and the volume is all on the left. How thick the stacks get depends on the whole book: about 3 px of paper for 20
pages, 6 for 100, 11 for 400 and 20 for 1,500 (28 at most, and less on a narrow window).

**Covers.** A PDF's cover is page 1, drawn by mupdf (the library that also writes the annotations; poppler's
`pdftoppm` is the fallback for files mupdf refuses or that are over 120 MB). A cover is only a cached picture in
`data/thumbs`, never part of your library, so these can change it safely:
- a card's menu has **Rebuild cover**, which throws the saved image away and draws it again from the file;
- Settings > Library has **Rebuild all covers**, which clears every saved cover; each is drawn again when you next browse
  (the browser re-checks covers every time, so a redrawn one always shows);
- in the reader, **File info > Use this page as the cover** keeps the page you are on (as the reader draws it) as the
  book's cover. Handy when page 1 is a blank or title page, or a publisher's scan that another renderer composes
  differently. It works for PDFs and comics; Rebuild cover undoes it.

**What cards show.** Settings > Library has a choice for each of the author / folder line, the format badge, the page
count, tags and the reading-progress bar: *Always*, *On hover* (it fades in while the pointer is on the card, or the
card is selected or has keyboard focus; touch screens, which cannot hover, always show it) or *Never*. The progress bar
also has *Until finished*, which hides it once a book is done. Old on/off settings carry over as Always / Never.

**Keys while scrolling.** ← and → do not animate: in a PDF or comic they go to the previous / next page (or spread, in
two-page view; a page wider than the window moves sideways instead), in an EPUB to the previous / next section, and a
held key keeps stepping. ↑ ↓ Space and PageUp/PageDown scroll as the browser does.

**Memory.** Only the pages within about a screen and a third of the view are drawn, and each page lets go of its parsed
data after drawing. A 350-page, 15 MB PDF takes roughly 250 to 500 MB in the browser while open (the PDF library, the
file itself and the drawn pages; more on a high-resolution screen and in two-page view) and it comes back down when you
leave the book.
