<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/cover-dark.png">
  <img alt="Notes — a minimal note-taking app backed by the file system" src="img/cover-light.png">
</picture>

# notes

A minimal note-taking app backed by the file system, for one person or several,
on a computer of your own or on a server.

Supports creating, editing, deleting, and listing notes.
Each note is stored as a directory with associated files.

## Demo

https://github.com/user-attachments/assets/15b29105-69e5-49c8-892c-4da7226dec2d

## Quick start

For yourself, on this computer, with [Docker](https://docs.docker.com/get-docker/):

    docker run -d --name notes --restart unless-stopped \
        -p 127.0.0.1:3000:3000 -v notes-data:/app/data vbarbarosh/notes

Open http://localhost:3000

For several people, or on a server, [authwall](https://github.com/vbarbarosh/authwall)
stands in front and signs everyone in, and each finds their own notes. The
bundled `docker-compose.yaml` starts both, with HTTPS where you want it.

## Documentation

Every way to run it, step by step: **[Running notes](docs/running.md)**

* [YouTube](docs/youtube.md) — downloads, and what to do when they fail on a
  server
* [The API](docs/README.md) — every request of the app
* [Changelog](CHANGELOG.md) — what each release changed, and what to do when
  upgrading

## YouTube downloads

Add a YouTube link to a note, then open its **⋯** menu and choose **Download
YouTube video** (best quality, video and audio in one file) or **Extract YouTube
MP3**. Files appear as attachments
under `files/youtube/`. A downloaded video also brings its thumbnail, and its
title is added at the end of the note. Repeating a job skips existing files. A
running job shows live progress with speed and ETA.

See [YouTube setup and VPS troubleshooting](docs/youtube.md) for installation,
proxy/cookie configuration, and diagnosing downloads that work on a PC but fail
on a server.

## Facebook reels

Add a Facebook reel link (`facebook.com/reel/<id>`, a `facebook.com/share/r/…`
share link or `fb.watch/…`) to a note, then choose **Download Facebook reel** in
its **⋯** menu. The reel and its thumbnail land under `files/facebook/`, and its
caption is added at the end of the note; a reel without a caption gives its
title instead, without the view and reaction counters. The job uses yt-dlp with
the same proxy, cookie and config settings as the YouTube jobs.

## Voice, camera and screen

The microphone, the camera and the screen beside 📎 record right into the note
being written. The microphone starts at once; the camera shows its picture
first and starts with **Record**; the screen starts once a tab, a window or a
whole screen is chosen in the browser's own picker. **Stop** keeps the recording
beside the text, where it can be played before the note is sent; **Send** stops
and sends in one press. The recordings are ordinary attachments,
`voice-<time>.m4a`, `camera-<time>.mp4` and `screen-<time>.mp4` where the
browser writes MP4.

A shared tab or window shows live over the notes, to draw on with a pen, an
arrow or a box: a mark is in the video from the moment it is drawn. **Float**
keeps the picture and its tools in a small window above all others, so one can
draw while working in the recorded window; browsers without such a window show
no button for it. A whole screen is not shown live, it would film itself:
**Draw** freezes it, in the video too, and takes the marks until **Done**. The
microphone records along and can be muted; a shared tab adds its own sound.

A recording that could not be uploaded stays on the page with **Try again** and
**Save to disk**, until it is saved or the page is closed.

Browsers open these devices only on `https://` or on `localhost`: anywhere else
the buttons are not shown. A browser that shares no screen, as on most phones,
shows no button for it.
