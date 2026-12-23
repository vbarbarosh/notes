# Jobs Architecture

This document is the specification for background jobs in the notes app.

Jobs are asynchronous actions that run against a note. Each job is executed as a
separate process, has a dedicated working directory, and reports its state
through a required `status.json` file.

## Storage Layout

Jobs are stored under `data/jobs/`.

```text
data/jobs/
  active/
    20260427_121500-youtube-thumbnails/
      status.json
      tmp/
  finished/
  failed/
  confirmed/
```

Each job run gets its own directory. The directory name is the job `uid`.

Suggested `uid` format:

```text
<timestamp>-<job_name>
```

Example:

```text
20260427_121500-youtube-thumbnails
```

## Job Status File

`status.json` is special and required. Every job directory must contain it.

Example:

```json
{
  "pid": 12345,
  "uid": "20260427_121500-youtube-thumbnails",
  "note_uid": "20260427_120000",
  "job_name": "youtube-thumbnails",
  "status": "running",
  "user_friendly_status": "Connecting...",
  "created_at": "2026-04-27T12:15:00.000Z",
  "started_at": "2026-04-27T12:16:00.000Z",
  "finished_at": null
}
```

Fields:

- `pid`: operating system process id for the running job process.
- `uid`: unique id for this job run.
- `note_uid`: note id the job is working on.
- `job_name`: name of the job handler.
- `status`: machine-readable status.
- `user_friendly_status`: short status text suitable for the UI.
- `created_at`: timestamp when the job was created.
- `started_at`: timestamp when the process started.
- `finished_at`: timestamp when the process finished, or `null`.

## Status Values

Initial status values:

- `queued`: job directory exists, but the process has not started yet.
- `running`: job process is active.
- `finished`: job process completed successfully.
- `failed`: job process failed.

## Handler Layout

Job handlers live under:

```text
src/jobs/<job_name>/
```

Each handler is self-contained and exposes an executable:

```text
src/jobs/<job_name>/bin/run
```

Example:

```text
src/jobs/youtube-thumbnails/bin/run
```

## Handler Execution Contract

The app executes a job handler as a separate process.

Working directory:

```text
data/jobs/active/<job_uid>/
```

Command:

```text
src/jobs/<job_name>/bin/run <note_path>
```

The only argument is the path to the note.

Example:

```text
src/jobs/youtube-thumbnails/bin/run data/notes/20260427_120000
```

The note path will always look like:

```text
data/notes/<note_uid>
```

## Job Lifecycle

New jobs are created under:

```text
data/jobs/active/
```

When a job process exits successfully, its directory is moved to:

```text
data/jobs/finished/
```

When a job process fails, its directory is moved to:

```text
data/jobs/failed/
```

After the user reviews a completed or failed job, the job can be manually marked
as confirmed. Confirmed jobs are moved to:

```text
data/jobs/confirmed/
```

This manual confirmation step exists so the user has a chance to see whether a
job completed or failed before it disappears from active attention.

## Polling

The first version uses polling.

The UI should poll job directories and show discovered jobs grouped by status.
The backend can implement this by scanning:

```text
data/jobs/active/*/status.json
data/jobs/finished/*/status.json
data/jobs/failed/*/status.json
```

Each returned job should include both the parsed `status.json` fields and the
current lifecycle bucket: `active`, `finished`, or `failed`.

Confirmed jobs are intentionally not returned to the frontend.

## Temporary Files

Each job may create temporary files inside its own working directory.

Suggested layout:

```text
data/jobs/active/<job_uid>/tmp/
```

Temporary files must not be written outside the job directory.

## Note Output Files

Final user-visible files produced by a job should be written into the note's
`files/` directory.

Example:

```text
data/notes/<note_uid>/files/youtube/<video_id>.jpg
```

## First Job: YouTube Thumbnails

Job name:

```text
youtube-thumbnails
```

Handler:

```text
src/jobs/youtube-thumbnails/bin/run
```

Behavior:

1. Read the note body from `README.md`.
2. Extract YouTube video ids from links.
3. Download thumbnails into the job working directory.
4. Validate downloaded files as images.
5. Write final thumbnails into the note's `files/` directory.

Suggested final layout:

```text
data/notes/<note_uid>/files/youtube/<video_id>.jpg
```

Suggested temporary layout:

```text
data/jobs/active/<job_uid>/tmp/<video_id>.jpg
```

The job should be idempotent at the output-file level. If the final thumbnail
already exists, the job should skip it instead of creating a duplicate.

## Second Job: YouTube MP3

Job name:

```text
youtube-mp3
```

Handler:

```text
src/jobs/youtube-mp3/bin/run
```

Behavior:

1. Read the note body from `README.md`.
2. Extract YouTube video ids from links.
3. Use `yt-dlp` and `ffmpeg` to extract MP3 audio.
4. Write temporary downloads into the job working directory.
5. Write final MP3 files into the note's `files/` directory.

Required external commands:

```text
yt-dlp
ffmpeg
```

Suggested final layout:

```text
data/notes/<note_uid>/files/youtube/<video_id>.mp3
```

Suggested temporary layout:

```text
data/jobs/active/<job_uid>/tmp/<video_id>.mp3
```

The job should be idempotent at the output-file level. If the final MP3 already
exists, the job should skip it instead of creating a duplicate.

## YouTube Video

Job name: `youtube-video`. Handler: `src/jobs/youtube-video/bin/run`.

Uses the shared YouTube downloader with the same note-link extraction, temporary
storage, and output-file idempotency as `youtube-mp3`. Downloads video and audio,
merges them into one file with ffmpeg. It also saves the video's thumbnail as
`files/youtube/<video_id>.jpg`, unless one is there already, and adds the
video's title as a new paragraph at the end of the note's `README.md`, unless
the note has it already. No codec preference is applied, so this
is the best quality YouTube offers — normally AV1 plus Opus, saved as
`files/youtube/<video_id>.webm`. The container is yt-dlp's choice: the job asks
for WebM and stores the file under the extension yt-dlp actually produced, and
looks existing downloads up by video id rather than by extension. The note menu
and API demo expose this action.

All media jobs write per-video results to `output.json`, keep successful
attachments after partial failures, and exit unsuccessfully if any video fails.
While running they report live progress in `status.json`'s
`user_friendly_status`, parsed by `stream_ytdlp_progress` from
`@vbarbarosh/node-helpers` and delivered through a `user_friendly_status`
callback — percentage, part, size, speed, ETA and elapsed duration during a
download, `Merging...` while merging — rate-limited to one write per second.
See [YouTube configuration and troubleshooting](docs/youtube.md) for dependencies,
proxy/cookie settings, and VPS-specific failures.

## Facebook Reel

Job name: `facebook-reel`. Handler: `src/jobs/facebook-reel/bin/run`.

Reads `facebook.com/reel/<id>`, `facebook.com/share/r/<code>` and
`fb.watch/<code>` links from the note and downloads each reel with the shared
yt-dlp helper, merged into MP4, as `files/facebook/<reel_id>.mp4`, with its
thumbnail as `files/facebook/<reel_id>.jpg`. The reel's caption is added as a
new paragraph at the end of the note's `README.md`; without a caption, its
title, minus the leading view and reaction counters. Text the note already has
is not added again. A `reel/<id>` link that is already downloaded is skipped
without contacting Facebook; a share link names its reel only once yt-dlp has
followed it, so it is downloaded and then skipped. `output.json` lists
`created`, `skipped`, the added `texts` and `errors`.

## Terminal Job

Job name:

```text
terminal
```

The terminal job is an **interactive** job. Unlike the batch jobs above, it does
not run a `src/jobs/<job_name>/bin/run` handler to completion. Instead it keeps
an interactive `bash` shell alive and lets the user drive it from the browser
like a normal terminal.

It is off until `NOTES_TERMINALS` is `true` or `1`, since the shell reaches the
notes of every user, and it needs a signed-in user. Otherwise the server answers
403, the list of jobs says `terminals: false`, and the pages do not offer it.

Because of this, the terminal job intentionally deviates from the standard
handler execution contract:

- There is no `src/jobs/terminal/bin/run` file.
- The shell runs in a real pseudo-terminal (PTY), not with redirected pipes, so
  it has a prompt, line editing, colors, and job control.
- The shell process is a child of the app server process (not a fully detached
  process), because the server pipes terminal I/O to the browser.

Everything else still follows the jobs model: the job gets its own directory
under `data/jobs/active/<job_uid>/`, has a required `status.json`, and is moved
through the lifecycle buckets.

### Status

`status.json` for a terminal job carries an extra field:

```json
{
  "job_name": "terminal",
  "job_kind": "terminal",
  "status": "running",
  "user_friendly_status": "Terminal running"
}
```

`job_kind: "terminal"` lets the UI tell interactive jobs apart from batch jobs.

### Working Directory

The shell starts with its current working directory set to the note path:

```text
data/notes/<note_uid>/
```

### Transport

Terminal I/O travels over a WebSocket, since the existing job event stream
(`GET /api/v1/jobs/events`) is one-directional and can not carry keystrokes.

```text
WS /api/v1/jobs/<job_uid>/tty
```

Messages are JSON:

- client → server: `{"type": "input", "data": "..."}` — keystrokes.
- client → server: `{"type": "resize", "cols": <n>, "rows": <n>}` — terminal size.
- server → client: `{"type": "output", "data": "...", "begin": <n>}` — shell
  output, and how many characters of it came before this piece.
- server → client: `{"type": "heartbeat"}` — every 25 seconds, so that no proxy
  cuts a quiet connection. When nothing has come for a minute, the page takes the
  connection for dead and makes a new one.

The server keeps a bounded scrollback per session and replays it when a socket
connects, so a reattaching client is not greeted by a blank screen.

A client that has lost its connection adds `?since=<n>`, how much of the output it
has, and gets what came after that, so its screen goes on where it was. When the
server no longer keeps all of it, `begin` says so: the client clears its screen
first.

The server closes the socket with the code 1000 when the shell has ended. Closed
in any other way, the shell may still run: the page asks for the active jobs and
connects again while the terminal is among them.

### Lifecycle

- Created with `POST /api/v1/jobs/terminal` (body `{note_uid}`), like other jobs.
- Closing the browser panel only detaches the WebSocket; the shell keeps running
  and the job stays `active`, so it can be reopened from its job row.
- Typing `exit` (or Ctrl-D) ends the shell. The job is then moved to `finished`
  (or `failed` on a non-zero exit code).
- If the server stops, its in-memory PTY sessions can not survive. A terminal
  job left in `active/` without a matching in-memory terminal session is
  recovered as failed on the next jobs scan.

## Safety Rules

- Every job must have `status.json`.
- Each job run must have its own directory.
- Job handlers must run as separate processes.
- A handler receives only the note path as an argument.
- Temporary files must stay inside the job working directory.
- Final user-visible artifacts must go under the note's `files/` directory.
- Failed jobs should keep their directory for debugging.
- Jobs must be moved through lifecycle buckets instead of being deleted
  automatically.
