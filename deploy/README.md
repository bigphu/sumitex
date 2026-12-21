# Deploying SumiTeX

This guide puts SumiTeX on a server of your own, for you or a group, behind HTTPS. It takes about an hour, most of it waiting for the image to build.

SumiTeX runs as three containers: SumiTeX itself, MongoDB and Redis. With sandboxed compiles on (the default), every compile also runs in a short-lived TeX Live container, so a document can't touch the server or other people's files.

## What you need

- **A Linux server**, x86-64. Running it for a small group needs about 4 GB of memory. Building the image yourself wants about 8 GB and 4 CPUs; the published image (step 2) needs no build.
- **About 60 GB of free disk**: around 10 GB for the SumiTeX images and 30 GB for a full TeX Live image, plus your projects and room for upgrades. Without sandboxed compiles (step 4), about 20 GB.
- **Docker Engine 24 or later with the Compose plugin** (`docker compose version` should work). [Install Docker](https://docs.docker.com/engine/install/).
- **Git**.
- **A domain name** pointing at the server, for HTTPS.

The commands below assume a user that can run `docker` (in the `docker` group) and `sudo`.

## 1. Get the code

```bash
git clone https://github.com/bigphu/sumitex.git
cd sumitex
git checkout v0.5.1
```

Pick the [latest release](https://github.com/bigphu/sumitex/releases) in place of `v0.5.1`.

## 2. Get the image

From v0.10.0 on, each release's image is built on GitHub and published as `ghcr.io/bigphu/sumitex`, so you can skip the build. If the server can reach GitHub:

```bash
docker pull ghcr.io/bigphu/sumitex:0.10.0
docker tag ghcr.io/bigphu/sumitex:0.10.0 sumitex/sumitex:0.10.0
```

If it can't (some networks block GitHub), send the image through a machine that can, with `deploy/relay-image` (see [Upgrading](#upgrading)).

Or build it yourself:

```bash
deploy/build-image
```

This builds `sumitex/sumitex:0.5.1` (the version comes from the release you checked out) and tags it `latest` too. The first build takes 30–60 minutes; later ones reuse Docker's cache. It builds from a clean copy of the commit, so local edits you haven't committed are left out.

If downloading TeX Live is slow, pick a closer [CTAN mirror](https://ctan.org/mirrors):

```bash
TEXLIVE_MIRROR=https://mirror.example.org/CTAN/systems/texlive/tlnet deploy/build-image
```

## 3. Configure

```bash
cd deploy
cp .env.example .env
```

Edit `.env`. At the least:

- **`SUMITEX_DATA_DIR`**: where everything is kept, as an absolute path. Create it first:

  ```bash
  sudo mkdir -p /srv/sumitex
  ```

- **`OVERLEAF_SITE_URL`**: the address people will use, such as `https://latex.example.com`.
- **`OVERLEAF_INVITE_TOKEN_SECRET`** and **`OVERLEAF_SESSION_SECRET`**: two different random strings. Generate each with:

  ```bash
  openssl rand -hex 32
  ```

- **`OVERLEAF_SECURE_COOKIE=true`**: uncomment it once the site is served over HTTPS (step 6). Any value turns it on, so keep the line commented out while you test over plain HTTP.

On a server with 4 GB of memory, also add `docker-compose.small.yml` to `COMPOSE_FILE` (the line is in `.env.example`): it caps the memory MongoDB keeps, from up to half the RAM to 0.5 GB.

On a small server you can also run fewer processes. Both settings are in `.env.example`, off by default. With both on, the app container used about 785 MB in testing, against about 1.1 GB with both off. They need an image newer than 0.10.0. To turn them off, remove them and run `docker compose up -d`.

- **`SUMITEX_ONE_WEB_PROCESS=true`** runs one web process for both the site and its internal API, instead of two copies of the web app. Nothing changes for users.
- **`SUMITEX_SKIP_SERVICES=linked-url-proxy,notifications`** doesn't start these optional services, and turns off what they do:
  - `linked-url-proxy`: adding a file from a URL, Open in Overleaf from a URL, and the AI assistant reading web pages. Projects that already have URL files keep them, but can't refresh them.
  - `notifications`: the notices at the top of the dashboard, such as "you've been invited to a project". Invitation emails and links still work.

  Chat can't be skipped: it also stores review comments.

The rest can stay as it is: the app name, the TeX Live images and email are explained in the file.

## 4. Get TeX Live

Sandboxed compiles need the TeX Live image named in `.env`. It's large, so pull it before the first start:

```bash
docker pull ghcr.io/ayaka-notes/texlive-full:2026.1
```

To offer several years, list each in `ALL_TEX_LIVE_DOCKER_IMAGES` (with names in `ALL_TEX_LIVE_DOCKER_IMAGE_NAMES`), pull each one, and users can pick one per project.

**Only trusted users?** You can skip the sandbox and compile inside the SumiTeX container with its smaller TeX Live. Set `COMPOSE_FILE=docker-compose.yml` in `.env` and skip this step. Don't do this on a server open to strangers: compiles could then read the server's files.

## 5. Start it

```bash
docker compose up -d
docker compose logs -f sumitex
```

The first start sets up the database and takes a minute or two. It's ready when the log quiets down; press Ctrl+C to stop following it (SumiTeX keeps running).

SumiTeX now listens on `127.0.0.1:8080`, on the server only. To reach it before HTTPS is set up, tunnel from your own computer:

```bash
ssh -L 8080:127.0.0.1:8080 you@your-server
```

Then open <http://localhost:8080/launchpad> and **create the first admin account**, then log in with it. The launchpad offers this only while there are no users.

## 6. HTTPS

Put a reverse proxy in front for HTTPS. [Caddy](https://caddyserver.com/docs/install) is the shortest: it gets and renews the certificate on its own. In `/etc/caddy/Caddyfile`:

```
latex.example.com {
	reverse_proxy 127.0.0.1:8080
	request_body {
		max_size 100MB
	}
}
```

Then reload it with `sudo systemctl reload caddy`.

With **nginx** instead (certificates from certbot or your own):

```nginx
server {
    listen 443 ssl;
    server_name latex.example.com;
    ssl_certificate     /etc/letsencrypt/live/latex.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/latex.example.com/privkey.pem;

    client_max_body_size 100m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        # Real-time collaboration uses WebSockets
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 10m;
        proxy_send_timeout 10m;
    }
}

server {
    listen 80;
    server_name latex.example.com;
    return 301 https://$host$request_uri;
}
```

Once HTTPS works, set `OVERLEAF_SECURE_COOKIE=true` in `.env` and apply it:

```bash
docker compose up -d
```

## 7. Invite people

As the admin, open `/admin/register` (also under the **Admin** menu) to add accounts. Each new user gets a link to set a password; without email (below), copy the link from that page and send it yourself.

**Email**, for invitations and password resets: fill in the `OVERLEAF_EMAIL_…` lines in `.env` with your SMTP server's details. Then set `EMAIL_CONFIRMATION_DISABLED=false` and run `docker compose up -d`.

Logging in with LDAP, SAML or OpenID Connect works as in AyakaLeaf Pro; see its [documentation](https://github.com/ayaka-notes/ayakaleaf-pro).

## 8. The SumiTeX guide (optional)

SumiTeX can give every user a Vietnamese handbook and a playground to practise in. The sources are in [`guide/`](../guide/README.md).

1. **Zip the two projects** on your computer:
   ```bash
   cd guide/so-tay && zip -r ../so-tay.zip . && cd ../san-tap && zip -r ../san-tap.zip . && cd ../..
   ```
2. **Upload them as the admin:** **+ New → Existing project (.zip)**, once with `so-tay.zip` and once with `san-tap.zip`. Rename them "Sổ tay SumiTeX" and "Sân tập SumiTeX (gốc)".
3. **Copy their ids** from the address bar (`/project/<id>`) into `.env`:
   ```
   SUMITEX_GUIDE_PROJECT_ID=<the handbook's id>
   SUMITEX_PLAYGROUND_PROJECT_ID=<the playground's id>
   ```
4. **Restart:**
   ```bash
   docker compose up -d
   ```

From then on, each user's next sign-in shares the handbook with them read-only, under **Shared with you**. Admins get edit rights instead. The handbook has a bar with **Open my playground**, which makes the user's own copy of the playground. The dashboard, the Help menu and the command palette link to both.

To update, edit the two projects as the admin; everyone sees handbook changes at once. After changing the exercises, bump the line `% Phiên bản sân tập: …` in the playground's `main.tex`; users then see **Get the new exercises**, and their old copy is kept. `guide/README.md` explains how to publish a new handbook version.

## 9. Git and MCP integration (optional)

The **Integrations** panel in the editor gives each project a `git clone` address (pushes come back as changes) and an MCP server, so AI tools such as Claude Code, Cursor or VS Code can read, edit and compile the project. Git needs Overleaf's git-bridge service; MCP comes with the same switch. It runs as one more container, `docker-compose.git.yml`, and takes about 100–300 MB of memory.

1. Make its data folder; the service runs as user 1000:

   ```bash
   sudo mkdir -p /srv/sumitex/git-bridge && sudo chown 1000:1000 /srv/sumitex/git-bridge
   ```

2. Add the file to `COMPOSE_FILE` in `.env`, after the ones already there:

   ```
   COMPOSE_FILE=docker-compose.yml:docker-compose.sandbox.yml:docker-compose.small.yml:docker-compose.git.yml
   ```

3. Get the image and start it:

   ```bash
   docker compose pull git-bridge && docker compose up -d
   ```

   If your server can't reach `quay.io`, pull `quay.io/sharelatex/git-bridge:latest` on another machine, `docker save` it, copy the file over and `docker load` it, as with the SumiTeX image.

Clones go through SumiTeX's own address (`https://your.site/git/<project id>`): the image's nginx passes them on, so your reverse proxy needs nothing new. Users log in to git, and connect MCP clients, with a token they make in **Account settings › Git integration**; the Integrations panel shows the exact commands for each tool. MCP is at `https://your.site/project/<project id>/mcp` and goes through your proxy's ordinary `location /`. `deploy/backup` includes the git repositories once the folder exists.

## Day to day

Run these from the `deploy` folder:

| To | Run |
|---|---|
| See what's running | `docker compose ps` |
| Follow the logs | `docker compose logs -f sumitex` |
| Restart | `docker compose restart sumitex` |
| Stop everything | `docker compose stop` |
| Start again | `docker compose up -d` |
| Open a shell inside | `docker compose exec sumitex bash` |

## Backups

Everything lives in `SUMITEX_DATA_DIR`. `deploy/backup` stops SumiTeX for a minute, packs the data (projects, history, database; compile scratch files are left out), starts it again and keeps the newest 7 archives in `SUMITEX_DATA_DIR/backups`:

```bash
sudo deploy/backup
```

Run it as root, since the containers write files as root. To run it every night at 04:30, add this to root's crontab (`sudo crontab -e`):

```
30 4 * * *  /home/you/sumitex/deploy/backup >> /var/log/sumitex-backup.log 2>&1
```

Copy the archives somewhere other than the server (another machine, or object storage). To restore, stop SumiTeX (`docker compose stop`), unpack an archive into an empty `SUMITEX_DATA_DIR`, and start it again.

## Upgrading

Read the release notes first, for anything to do by hand. Then back up (`sudo deploy/backup`) and get the new release's image in one of three ways.

**The server can reach GitHub:** pull the published image and give it the local name.

```bash
docker pull ghcr.io/bigphu/sumitex:0.10.1
docker tag ghcr.io/bigphu/sumitex:0.10.1 sumitex/sumitex:0.10.1
```

**The server can't reach GitHub:** relay it through a laptop that can. From a checkout of this repository on the laptop:

```bash
deploy/relay-image 0.10.1 you@your-server
```

It downloads the image with `deploy/fetch-image` (Python 3, no Docker needed on the laptop), uploads it, loads it on the server and checks that it starts. If the download or upload is cut off, run it again to resume. It needs `/srv/sumitex/incoming` on the server, writable by you (`SUMITEX_INCOMING` to use another folder), and asks for your SSH key's passphrase once.

**Build it yourself:** on any machine with about 8 GB of memory.

```bash
git fetch --tags
git checkout v0.10.1          # the new release
deploy/build-image
```

Then, on the server, set `SUMITEX_VERSION` in `deploy/.env` to the new version and start it:

```bash
cd deploy
docker compose up -d
```

Database changes run on their own at start. To go back, set the old `SUMITEX_VERSION` and restore the backup you made.

**Publishing images (maintainers):** the `SumiTeX image` workflow (`.github/workflows/sumitex-image.yml`) builds and publishes the image when a `v*` tag is pushed, or by hand from the Actions tab for an existing tag. The image takes the repository's visibility: this repository is public, so its images are too and pulling needs no login. A private fork publishes private images: log in to `ghcr.io` before pulling them.

## When something goes wrong

- **"Missing required secrets"** in the log: `OVERLEAF_INVITE_TOKEN_SECRET` is empty in `.env`.
- **Compiles fail at once, or say the image can't be found**: the TeX Live image from `.env` isn't pulled (step 4), or the name in `TEX_LIVE_DOCKER_IMAGE` doesn't match what `docker images` lists.
- **Logged out at every click, or "invalid CSRF token"**: `OVERLEAF_SECURE_COOKIE` is set but the site is reached over plain HTTP. Use HTTPS, or comment the line out.
- **The editor connects, then disconnects**: the proxy isn't passing WebSockets. Check the `Upgrade` and `Connection` lines in the nginx example.
- **Uploads fail**: raise the proxy's body size limit (`client_max_body_size` in nginx, `max_size` in Caddy).
- **The build stops with "killed" or exit code 137**: not enough memory. Add swap or build on a bigger machine; the image runs fine with less.
- **Port 8080 is taken**: change `SUMITEX_PORT` in `.env`, and the proxy to match.

Still stuck? [Open an issue](https://github.com/bigphu/sumitex/issues) with the output of `docker compose ps` and the last 100 lines of `docker compose logs sumitex`, minus anything private.

## Licence

SumiTeX is under the [GNU AGPL v3](../LICENSE). Running it unchanged for others is fine. If you change it and let others use it over a network, the AGPL asks you to offer them your changed source, for example with a link in the footer (`OVERLEAF_RIGHT_FOOTER` in `.env`) to your fork.
