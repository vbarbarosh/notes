# Running notes

notes serves one person or several, on a computer of your own or on a server.
[authwall](https://github.com/vbarbarosh/authwall) stands in front and signs
people in, and each finds their own notes.

<p><picture>
  <source media="(prefers-color-scheme: dark)" srcset="../img/running-dark.svg">
  <img alt="The browsers of Anna and Boris reach authwall, on a server through caddy, which adds HTTPS. authwall signs them in and tells notes who it is; notes keeps the notes of Anna and of Boris apart." src="../img/running-light.svg">
</picture></p>

| For            | Where                              | How                                                |
|----------------|------------------------------------|----------------------------------------------------|
| You            | This computer                      | [One command](#one-command), no sign-in            |
| You            | This computer and the home network | [With a sign-in](#with-a-sign-in)                  |
| Several people | This computer and the home network | [For several people](#for-several-people)          |
| One or several | A server on the internet           | [On a server, with HTTPS](#on-a-server-with-https) |

All of it runs in [Docker](https://docs.docker.com/get-docker/), with Compose
2.24 or newer, on an x86-64 processor.

## One command

```sh
docker run -d --name notes --restart unless-stopped \
    -p 127.0.0.1:3000:3000 -v notes-data:/app/data vbarbarosh/notes
```

Open http://localhost:3000

The notes are kept in the Docker volume `notes-data`. Nobody signs in, so only
this computer may reach it: that is what `127.0.0.1` is for.

## With a sign-in

One file, [docker-compose.yaml](../docker-compose.yaml), serves this and all
that follows. Take it into a folder of its own:

```sh
mkdir notes && cd notes
curl -O https://raw.githubusercontent.com/vbarbarosh/notes/main/docker-compose.yaml
```

Put your name and password into a file `.env` beside it:

```sh
AUTHWALL_SEED=anna:a-long-password
```

Start it:

```sh
docker compose up -d
```

Open http://localhost:3000

The same command applies each later change of `.env`. Make a password of letters
and digits, as `openssl rand -hex 12` prints one: `:`, `;` and `$` have a meaning
of their own in that line.

Without `.env` the user is `foo` with the password `foo`, for a first look. That
account stays when you add your own: delete it on its profile page,
`/auth/profile`.

### From your phone, at home

Two more lines in `.env`, with the address this computer has in your network:

```sh
NOTES_LISTEN=0.0.0.0
AUTHWALL_PUBLIC_URL=http://192.168.1.20:3000
```

Without HTTPS the password crosses the network readable, and a browser offers no
microphone, camera or screen. On the internet use
[HTTPS](#on-a-server-with-https).

## For several people

Name them all, with `;` between them:

```sh
AUTHWALL_SEED=anna:first-password-of-anna;boris:first-password-of-boris
```

Each signs in with their own name and finds their own notes, never those of
another:

<p><picture>
  <source media="(prefers-color-scheme: dark)" srcset="../img/two-people-dark.png">
  <img alt="Two windows of the same notes, side by side: Anna signed in, with the notes of Anna, and Boris signed in, with the notes of Boris" src="../img/two-people-light.png">
</picture></p>

- **Add somebody:** add them to the line and run `docker compose up -d`. Nobody
  is signed out.
- **A new password:** each sets it on their own profile page, `/auth/profile`.
  The one in `.env` counts only when the account is made.
- **A forgotten password** comes back by email only. Set up
  [a mailer](https://vbarbarosh.github.io/authwall/config.html#authwall_mailer),
  and give people their address from the start,
  `anna:first-password-of-anna:anna@example.com`. Without it, make a new account
  and [move the notes](#moving-notes-into-an-account) there.
- **Remove somebody:** take them out of the line, and have them delete the
  account on their profile page; until then it still signs in. Their notes stay
  [on the disk](#where-everything-is-kept).
- **Let visitors make accounts themselves:** `AUTHWALL_SIGN_UP=true`. Whoever
  reaches the sign-in page can do it then.
- **Leave the [terminal](#a-terminal-in-a-note) off:** it reads the notes of
  everyone.

authwall can do more, such as a sign-in with Google or by a link in an email.
[Its settings](https://vbarbarosh.github.io/authwall/config.html) go into `.env`
as well.

## On a server, with HTTPS

You need a server with Docker, a name that leads to it, here
`notes.example.com`, and its ports 80 and 443 open. The file is
[the same](#with-a-sign-in); beside it, in `.env`:

```sh
COMPOSE_PROFILES=https
AUTHWALL_PUBLIC_URL=https://notes.example.com
AUTHWALL_TRUST_PROXY=hops/1
AUTHWALL_SEED=anna:a-long-password
```

`docker compose up -d`, and open https://notes.example.com

The first line starts [caddy](https://caddyserver.com), which gets the
certificate by itself and renews it. `AUTHWALL_SEED` names one person or several,
as above. Leave `NOTES_LISTEN` out: it would open port 3000 as well, without
HTTPS.

YouTube turns many servers away: [what to do then](youtube.md).

### Behind a proxy you already have

Leave `COMPOSE_PROFILES` out too: notes then waits at `127.0.0.1:3000` of the
server. For nginx, beside your certificate:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    server_name notes.example.com;

    # Bigger files come in parts.
    client_max_body_size 50m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        # The terminal is a WebSocket.
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        # The progress of a download shows as it goes.
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
```

### Another sign-in than authwall

notes takes who you are from the header `X-Auth-User` (letters, digits, `_` and
`-`) and believes whoever sends it. Any proxy will do that signs people in, sets
this header and drops the one a visitor sends. Nobody may reach notes past it.

## A terminal in a note

With `NOTES_TERMINALS=true` in `.env` the **⋯** menu of a note opens a terminal
in the folder of the note. It is a shell in the container and reads the notes of
everyone: leave it off when you are not the only one.

It opens at the address in `AUTHWALL_PUBLIC_URL` only; at any other it finds no
connection.

## Where everything is kept

```
data-authwall/                   the accounts, and the key that signs them in
data-notes/users/
└── awuser_…/                    one person
    ├── notes/20261222_170013/   one note
    │   ├── README.md            its text
    │   └── files/               what is attached to it
    ├── trash-bin/               what was deleted
    └── chunks/, temp-uploads/   files on their way; what is left there goes a day later
data-caddy/                      the certificate, on a server
```

A backup is a copy of the first two, made while nothing runs:

```sh
docker compose stop
sudo tar czf notes-backup.tgz data-notes data-authwall
docker compose start
```

### Moving notes into an account

The folder of an account is made at its first sign-in; right after it,
`ls -t data-notes/users` prints it first. Copy the notes there, then write a note
in the app: the list is made anew, with all of them.

What you wrote with [the one command](#one-command), after `docker rm -f notes`:

```sh
docker run --rm -v notes-data:/old -v "$PWD/data-notes:/app/data" vbarbarosh/notes \
    cp -a /old/notes/. data/users/awuser_NEW/notes/
```

The notes of another account:

```sh
docker compose exec notes \
    cp -a data/users/awuser_OLD/notes/. data/users/awuser_NEW/notes/
```

## Updating

Every release is an image on
[Docker Hub](https://hub.docker.com/r/vbarbarosh/notes), under three tags: its
version, as `1.1.0`, its major version, `1`, and `latest`.
[The changelog](../CHANGELOG.md) says what each one changed, and under Upgrading
what to do. Then:

```sh
docker compose pull
docker compose up -d
```

After [the one command](#one-command) it is `docker pull vbarbarosh/notes`,
`docker rm -f notes` and the same command again: the volume keeps the notes.
