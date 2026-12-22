<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/cover-dark.png">
  <img alt="Notes — a minimal note-taking app backed by the file system" src="img/cover-light.png">
</picture>

# notes

A minimal note-taking app backed by the file system.

Supports creating, editing, deleting, and listing notes.
Each note is stored as a directory with associated files.

## Demo

https://github.com/user-attachments/assets/15b29105-69e5-49c8-892c-4da7226dec2d

## Authentication

Natively supports [authwall](https://github.com/vbarbarosh/authwall) — a minimal login
gateway for protecting internal apps. Authwall sits in front of the app as a reverse
proxy, handles sign-in, and forwards each authenticated request with an `X-Auth-User`
header, which the app picks up as the current user.

The bundled `docker-compose.yaml` runs this setup out of the box, for this
computer only:

    docker compose up
    # http://localhost:3000 — sign in via authwall (seed user foo, password foo)

To open the app to a network, first give it a user of your own, in `.env`:

    AUTHWALL_SEED=me:a-long-password
    NOTES_LISTEN=0.0.0.0

A `foo` made by an earlier start stays: change its password.

The sign-in page makes no accounts: the users are those of `AUTHWALL_SEED`.
With `AUTHWALL_SIGN_UP=true` in `.env` every visitor can make one.

With `NOTES_TERMINALS=true` in `.env` the **⋯** menu of a note opens a terminal
in the folder of the note. It is a shell in the container and reads the notes of
every user: leave it off when you are not the only one.

## Docker image

Every release is an image on Docker Hub,
[vbarbarosh/notes](https://hub.docker.com/r/vbarbarosh/notes), under three
tags: its version, as `1.1.0`, its major version, `1`, and `latest`. To run it
without the sign-in, for this computer only:

    docker run -p 127.0.0.1:3000:3000 -v notes-data:/app/data vbarbarosh/notes

[CHANGELOG.md](CHANGELOG.md) says what each release changed, and what to do
when upgrading.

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
