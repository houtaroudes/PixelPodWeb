# PixelPodWeb

* **GITHUB LINK** : `https://github.com/houtaroudes/PixelPodWeb` **(My Public Repo)**
                     **(Solo Dev and Main Programmer/Coder of Group 1)(Bryan Sacueza)**
* **P.S** : **I started this developing since march and debugging this for more than 2months just uploaded on my github (May 24.2026)**
            **I don't want anyone steal or copy my own website :)**

## File Structure

```PHP
pixelpodweb/
├── admin/
│   ├── css/admin.css
│   ├── js/admin.js
│   ├── includes/ (header, footer, sidebar)
│   ├── index.php        ← Dashboard
│   ├── bookings.php     ← Manage bookings
│   ├── services.php     ← Manage packages
│   ├── customers.php    ← View customers
│   ├── events.php       ← Event calendar
│   ├── payments.php     ← Payment tracking
│   ├── inquiries.php    ← Contact messages
│   ├── analytics.php    ← Charts & reports
│   └── settings.php     ← Admin settings
├── api/
│   └── booking_status.php
├── config/
│   └── database.php     ← DB settings 
├── includes/
│   ├── auth.php
│   ├── header.php
│   └── footer.php
├── public/
    ├── css/style.css
    ├── js/main.js
    ├── index.php        ← Home page
    ├── services.php     ← Services
    ├── booking.php      ← Book now
    ├── contact.php      ← Contact
    ├── login.php
    ├── register.php
    ├── dashboard.php    ← Customer portal
    └── logout.php
├── router.php           ← front controller for the built-in server
└── booth/               ← browser-only photobooth (Vite, no backend)
```

***

## Run It Locally

Every link in the app is built as `SITE_URL . '/public/...'`, and the admin area and uploaded photos sit beside `public/` instead of inside it, so the web root has to be the project root. `router.php` is the front controller that makes serving that root safe: it blocks `config/`, `includes/`, `database/` and `docs/`, sends `/` to the landing page, and hands every real file back to the built-in server.

```bash
# 1. Database: import the dump, then create config/database.php
mysql -u root pixelpod_db < database/pixelpod_db.sql
cp config/database.example.php config/database.php     # then fill in the values

# 2. Serve (docroot is the project root on purpose)
SITE_URL=http://127.0.0.1:8123 php -S 127.0.0.1:8123 router.php
```

- Landing page: http://127.0.0.1:8123/public/index.php
- Admin: http://127.0.0.1:8123/admin/index.php

`config/database.php` reads `DB_*`, `SITE_URL`, `APP_ENV` and `APP_DEBUG` from the environment first, so a host is configured from its dashboard rather than from a committed file. `railway.json` runs the same `router.php` front controller through `php -S`, which means a local run and a deployment exercise the same paths.

## The Browser Booth

`booth/` is a second, browser-only photobooth: pick a layout and a look, sit through the countdown, and leave with one strip. It composites on a canvas and needs no PHP or database, so it deploys anywhere static.

```bash
cd booth
npm install
npm test        # strip geometry, filters and filename tests
npm run dev
```

## Generated Files

Two files here are built from a source rather than written by hand. Each has a
script that rewrites it, and takes `--check` to fail when the file on disk has
drifted from its source:

| File | Source | Rebuild |
|---|---|---|
| `includes/icons.php` | the glyph map in the script, read from Tabler | `node tools/build-icons.mjs` |
| `public/favicon.ico` | `public/favicon.svg` | `node tools/build-favicon-ico.mjs` |

The favicon script rasterises the SVG itself and encodes the PNG frames, so
rebuilding the icon needs no browser and no image tool. It writes 16, 32 and 48
pixel frames, and refreshes the copies under `booth/public/` and
`site-preview/` when those folders are there, because the booth and the
snapshot deploy on their own.

`tools/pre-commit-checks.mjs` runs on every commit through the workspace commit
guard. It re-checks the icon, compares the files the export copies
(`site-preview/css/style.css` and `site-preview/js/main.js`) with their sources,
and stops a change to a public page or to `includes/` that arrives without an
exported snapshot page, so a stale icon or snapshot cannot be committed. The
pages cannot be re-rendered inside a hook, so when an edit genuinely cannot
change what a page says, that last one is waived for the commit with
`PIXELPOD_SKIP_PAGE_CHECK=1 git commit ...`.

## Where It Is Live

Vercel cannot run PHP or MySQL, and the landing page reads its packages from the
database, so the two halves are hosted separately:

| What | Where | How |
|---|---|---|
| Landing page and packages | https://pixelpodweb.vercel.app | a static snapshot of the rendered pages, rebuilt with `node tools/export-static.mjs` against a running local server and committed to `site-preview/`, which is the folder the Vercel project serves |
| The browser booth | https://pixelpod-booth.vercel.app | the `booth/` app deployed on its own |

The Vercel project is connected to this repository, so every push deploys it,
and `vercel.json` points that deployment at `site-preview/`. That is what keeps
the URL working: without it a push publishes the repository root, and because
Vercel cannot execute PHP it hands the landing page's own source to the browser
as a download, with no packages rendered on it. After changing the public pages,
re-run the export and commit the new snapshot before pushing.

Booking, accounts and the admin area need PHP and a database session, so they
run locally, or on a PHP host. `railway.json` is already written for the second
route: point a Railway project at this repo, add a MySQL service, set `DB_HOST`,
`DB_NAME`, `DB_USER`, `DB_PASS`, `SITE_URL` and `APP_ENV`, then import
`database/pixelpod_db.sql`.
