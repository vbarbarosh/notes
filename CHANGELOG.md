# Changelog

What changes for those who use notes or run it. Each change adds its line
under Unreleased, and `bin/release` gives those lines to the version it makes.

## Unreleased

### Upgrading

- In the setup of `docker-compose.yaml` visitors make no accounts any more: the
  users are those of `AUTHWALL_SEED`. Run `docker compose pull` first, for an
  authwall older than 1.17 does not know the setting. Accounts made before stay;
  each that wrote a note has a folder in `data-notes/users/`. To let visitors
  make accounts, put `AUTHWALL_SIGN_UP=true` in `.env`.

- The terminal is off until `NOTES_TERMINALS=true` is set, in `.env` with Docker
  Compose. `TERMINAL_ENABLED` is no longer read.

- With a proxy of your own in front of the setup of `docker-compose.yaml`, put
  `AUTHWALL_TRUST_PROXY=hops/1` in `.env`: without it all visitors count as one,
  and the wrong passwords of one keep the others out.

- The first start clears the folders `chunks/` and `temp-uploads/` of each user of
  what failed uploads have left there, when it is older than a day. If a script of
  yours ever sent two files in one request, the second lies in `temp-uploads/`,
  under another name: take it out first.

- Thumbnails are made anew, each when it is first asked for. What lies beside `v4/` in
  the folder `thumbnails/` of each user is of no use any more and can be deleted.

### Security

- A request with a broken address can no longer stop the server.

- In the setup of `docker-compose.yaml` whoever reached the sign-in page could
  make an account, open a terminal and read everyone's notes.

- The terminal is off by default, and a note's menu does not offer it then. It
  is a shell for whoever signs in, and reads the notes of every user.

- A file from somebody else that you keep in a note can no longer act as you when
  you look at it: on the files page, in the demo browser, on the API page or by
  the bookmarks of a PDF. It could read and change all your notes. A page you
  open in a new tab keeps no cookies and no `localStorage` any more.

### Added

- [Running notes](docs/running.md) says how: for one person or several, on a
  computer of your own or on a server.
- The setup of `docker-compose.yaml` brings HTTPS by itself, with
  `COMPOSE_PROFILES=https` in `.env`, and takes every setting of authwall from
  there.

- `PUT /api/v1/notes/:note_uid/files/*?overwrite=0` makes a file only when its
  path is free, and answers 409 when it is not.

- `DELETE /api/v1/files/upload/:upload_id` drops an upload in chunks that nobody
  is going to finish.

### Changed

- `docker compose up` takes the released image; `docker compose up --build` makes
  one of your copy of the source.

- The API answers with the status that fits, such as 413 for a text that is too long
  and 409 for a file in the place of a folder: see "Errors and limits" in
  [the API](docs/README.md). Nearly every refusal was a 400.
- The text of a note sent to the API has to be a string. An object was stored as
  `[object Object]`.

### Fixed

- Of several files with one name uploaded at once, such as pasted pictures, all
  are kept; some replaced others.

- With no room left on the disk your notes can still be read, and a note that
  cannot be saved keeps its old text; the text was cut, and the server stopped.

- Opening a terminal no longer fails now and then with "An error occurred".
- Notes made in the same second are notes of their own; they became one, with
  the last text alone.

- A note deleted right after one of its files goes at once; it stayed, with "An
  error occurred".

- In a window as wide as half a screen the list at the side no longer covers the
  beginning of every line of your notes.

- A stray file among the notes no longer empties the page, nor does a file whose
  name has a backslash: the notes are listed without what cannot be read.

- Highlights, notes and bookmarks of a PDF are kept: when they did not load, when
  the PDF is open in two tabs, when you mark two places quickly or close the page
  right after, and in a note whose folder has a name. A file of them that is
  damaged is put aside, not written over.
- In a note, a list with numbers of three digits or more shows them whole: 1999
  was 99, and 100 was 00.
- In the dark theme the head of a table in a note can be read.
- After a picture is added to a long note, scrolling down to it no longer throws
  you back up when it loads.
- The setup of `docker-compose.yaml` starts in an empty folder on Linux; both
  apps ended at once there, for Docker had made their folders as root.
- In that setup a terminal opens at `http://localhost:3000`, and at any other
  address once `AUTHWALL_PUBLIC_URL` in `.env` names it; it ended at once.

- Hearts given to a track are kept: when they did not load, when you give two one
  right after the other, when the notes are open in two tabs, and in a note
  whose folder has a name. One not saved yet is pale; one that could not be
  saved is taken back, and the page says so, with **Try again**.

- What you type on the files page while a file is being saved is saved too, and
  so is what you type without a pause or right before you close the page. A save
  that takes long shows as "saving…" at the bottom. One that fails or gets no
  answer shows there in red, with the reason, and is tried again by itself. In
  both cases the page asks before you close it.

- On the files page a file or a folder whose name is taken gets a number, such as
  `plan_2.txt`. Renamed, moved, restored or dropped onto a taken name, it wrote
  over the file that was there or was never saved. A new file no longer replaces
  one of the same name that another tab has put into the note.

- A `.docx`, a `.sqlite` or a text in windows-1251 comes out of the files page as it
  went in. Dropped there, copied or downloaded, it was damaged. Such a text can now
  be read there, and not changed. An edit leaves the line ends of Windows as they
  are, and in the tree of a JSON file the numbers of more than 16 digits. A file
  that cannot be read is no longer added empty.

- A drawing keeps its last stroke on the files page. What was drawn or typed right
  before another file was opened was lost in Excalidraw, in a `.drawio.svg` or
  `.drawio.png` and in a JSON file, or went into the other file. A drawing that is
  only looked at is not saved any more. A damaged one is left as it is: Excalidraw
  emptied it, and draw.io saved the last drawing over it. An undo in a JSON file
  no longer brings the text of the file opened before.

- The demo browser keeps your text and keeps your notes apart. What was typed
  during a refresh, an upload or a rename was dropped, and so was a text when
  `README.md` was opened after it. Of two notes chosen quickly the wrong one could
  open, and files went to the note chosen before. A new text file no longer
  empties one that the page had not listed yet. A saved text keeps its line ends,
  and one that is not in UTF-8 can only be read there: a save destroyed it.

- A note and the list no longer go back to what they were. When they were read just
  as something changed, the old state was kept and shown again after a reload: the
  old text of a note, a deleted note, a list without the new one. It stayed so
  until the next change, and a note edited then lost its newer text.

- A note whose folder has a name of over 250 bytes is no longer missing from the
  list.

- The JSON Editor can be typed in: the text stays under the caret, long numbers
  keep their digits, and the text and the columns are there again after a reload.
  A document that is no list opens too, and a mistake in it is marked.

- The JSON Formatter no longer takes a character away while you type, and long
  numbers come out with all their digits. A text can be dragged onto it.

- Of two edits saved one right after the other the later one is kept, even when
  the page is closed at once. A deleted note, a deleted file or an old text no
  longer comes back for a moment, nor does what another device had deleted already.

- After the Back button the notes are shown as they are now, not as they were
  when you left.

- A picture pasted into a note while its text is being edited is shown at once.

- A folder dropped or pasted into a note is stored whole. Of more than 100 files
  the rest was left out without a word, and one inner folder that could not be
  read lost them all. A file over 50 MB keeps its folder, and what could not be
  read is named and can be tried again.

- A note can be saved while many files are on their way: four go at a time, and
  "Stop" keeps back those that wait. Their list stays inside the window, and the
  browser asks before the page is closed on them.

- The list of uploads no longer lies over the music player and the video, where it
  hid their buttons: wherever there is room it stands above them or beside them.
  The messages keep clear of all three. What found no room, as on a phone with a
  video open, leaves the player as soon as there is some.

- Any number of notes can be open. At an address without HTTPS, such as
  `http://localhost:3000`, every page kept one of the six connections a browser has
  for it: with six tabs open the next one stayed empty and nothing was saved. In
  Chrome one tab was enough: the sixth note opened one after another came a minute
  late.

- After a restart of the server the jobs on an open page go on. They stood still
  until the page was loaded again.

- A download or a terminal that does not start says so, with **Try again**; the
  click did nothing. So do the OK of a job, and jobs that do not load.

- 📋 copies a note at an address without HTTPS as well, and says when the browser
  did not copy. 📥 says why nothing was pasted.

- ▶ of a sound or a film plays on the page of a note, where it did nothing. A file
  that does not play is named with the reason, and so is a song that breaks off;
  Firefox went on to the next one then.

- A picture can be pasted into a note in WebKit, the engine of Safari, as well.

- A terminal whose connection drops, as when a laptop sleeps, connects again by
  itself and goes on where it was. It said "session ended" while the shell was
  still at work.

- The filter `#hearted`, to show or to hide, stays after a reload. With a filter
  on, the list no longer says "No notes match" while the notes are loading.

- Links, pictures, films and sounds in a note's text lead to the note's own files
  on every page. On the list, `[text](files/doc.txt)` and
  `<img src="files/photo.jpg">` led nowhere. A picture whose address begins with
  `data:` or `/` is shown too, and a film is no wider than the text.
- A link written in HTML opens in a new tab, as the others do. One to a part of
  the text, such as `#part`, stays on the page.

- A note just written can be changed, deleted, or given files and jobs before the
  server has it, as on a slow line. A change was refused with "The note is no
  longer on the server", and a deleted note came back. The date of a note is pale
  until it is saved.
- When a new note cannot be saved, the field gets back the text you typed last,
  not the first one.

- What you are typing is there again also when the browser itself was ended, as
  phones do. When its tab does not come back, the next page tells you of the text
  and shows it. Whoever else signs in in that browser does not see it.
- A click in the list at the side leads straight to its note. In a long list it
  ended beside the note, and the page jerked on its way.

- A note whose folder has a name, such as `20260718_120000-garden`, opens by its
  address and by links in other notes. On the files page it looked empty, and the
  first word typed there replaced its text. `#`, `?` and `%` in a name work too.
- A copy of a note's folder, made by hand, is a note of its own. Deleting the copy
  deleted the note, and what you typed into one was saved in the other.
- The long name of a folder stays in its card. Without spaces it ran across the
  whole page.

- An upload that fails leaves nothing on the server. What had come of a film stayed
  there for ever, out of sight, until the disk was full and not even a photo could
  be stored. What a closed tab leaves is removed a day later.
- A large file is stored over a slow line too. At 1 Mbit/s one of 45 MB ended after
  eleven minutes with "The server answered 408", and so did every further try.
- A film needs its room on the disk once. For a moment it needed it twice, and did
  not fit where there was enough for it.
- When another program cuts or deletes a file that is being sent, the page says that
  it could not be read. Firefox waited for five minutes first.
- A script that sends two files in one request is refused, with the reason. It was
  told that all went well, and one of them was not stored.

- A note takes a text of up to 1 MB, as much as a thick book. Above 100 KB it was
  refused with "An error occurred". In a note that long, code has colours only where
  its language is named, and none in a piece of over 100 KB: they would hold the page
  up for half a minute.
- A text that is too long is refused at once, and stays where you typed it. The page
  drew it as a note first, and hardly moved for that: some 20 seconds with 20 MB.
- When the server refuses something it says why, and every page shows it: a text or
  a name that is too long, a folder it may not write to, a file in the place of
  a folder. The pages said "An error occurred", a number, or nothing.
- A file with a very long name, such as 130 Cyrillic letters, is stored: the name is
  cut, and its extension stays. One with a name of over 250 bytes, in a note with
  a picture, is no longer said to have failed when it was changed, moved or deleted.
- The server no longer prints an error each time somebody leaves in the middle of
  a film.

- A file whose name begins with a dot, such as `.env` or what lies in `.github/`,
  keeps its name in a note, and opens. It lost the dot when it was attached, and one
  made on the files page was "Not Found" after a reload. With an `env` in the same
  note that page showed the text of `env` as that of `.env`, and a change there wrote
  it over the right one. Files attached before keep the name they got.
- The app runs in a folder with a dot in its path, such as `~/.local/notes`: no file
  and no picture of a note opened there.
- A file whose name ends in `.meta` opens.

- WebP, AVIF and moving PNG pictures are shown in a note; they were files to download.
- A photo taken with the phone held upright no longer lies on its side. The size of
  such a photo or film is the one it is seen in; its width and height were swapped.
- A picture that was replaced is shown as it is now, on a page that is open too. A
  chart that a program draws anew in the folder of a note stayed the first one for
  ever.
- A damaged picture is shown as far as it can be read, and so is one of more than 268
  million dots.
- A note deleted while its pictures are still loading goes at once; now and then it
  stayed, with "An error occurred".

### Dependencies

- The image has the newest of everything: Node.js 26.15.1, yt-dlp 2026.12.12,
  ffmpeg 9.1 in place of 7.1, tor 0.4.9.18.
- The drawings of the files page open in Excalidraw 0.18. Vue 3.5.48, jQuery 4.1,
  axios 1.22 and the other libraries of the pages are the newest.

## 1.1.0, 2026/12/22

### Upgrading

- `docker-compose.yaml` opens the app to this computer only. To reach it from
  other computers, first give it a user of your own in `.env`,
  `AUTHWALL_SEED=me:a-long-password`, then add `NOTES_LISTEN=0.0.0.0` there.
  The password of the user `foo`, made by an earlier start, stands in the
  README: change it.

### Security

- A link made by a stranger can no longer read the notes of whoever opens it.

- An edit or an upload by one user can no longer change the notes of another.
  The terminal, open to whoever signs in, still can.

### Added

- Voice and camera: the microphone and the camera beside 📎 record right into
  the note being written. Browsers allow both on `https://` and on `localhost`
  only.

- Screencasts: the screen button beside 📎 records a tab, a window or the whole
  screen with your voice, and you draw on the picture while it records.

- Each release is an image of its own on Docker Hub, tagged with its version.

### Fixed

- The text of a note that could not be saved stays, in a message with **Try
  again**; the old text came back in its place.

- What you write, upload or delete after your session has ended is not lost
  without a word: the page says that you are signed out, and **Try again** does
  it once you have signed in.

- When one of several files fails to upload, the others show at once and the
  failed one is named, with **Try again**. Of several files pasted into a note
  all are stored, not the first one alone.

- When the notes do not load, the page says why, with **Try again**; it stayed
  empty.

- The sign-in page is never taken for a file. Once your session has ended, the
  sandbox, the demo browser and the PDF page say so; they showed that page as
  the file's text, and the next save wrote it over the file.

- What you mark in a PDF while it cannot be saved is kept, and saved as soon as
  it can be; it was lost without a word.

- Edit on another note leaves the first one open, with what you typed there; it
  was dropped. Edit pressed twice on one note keeps the text too.

- What you are typing, into a note or a new one, is there again after a reload,
  and in a tab closed and opened again.

- After the Back button the list shows what you saved on the note's own page; it
  showed the text from before.

- YouTube videos play from a note again, and stand clear of the music player.

- A recording with sound and no picture is shown as a sound, not as a video.

- A new note shows at once: a selected tag, or any other filter, that would
  hide it is cleared.

- The image starts on a new, empty volume: `/app/data` belongs to the server.

### Dependencies

- Node.js 26.13.1 and yt-dlp 2026.10.26 in the image. Express 5 in the server;
  Vue 3 on every page, CodeMirror 6 in the editors, pdf.js 6 in the PDF page.

## 1.0.0

The image of 2026/10/10, made from `6b937b7`. What came before it stands in
the git log.
