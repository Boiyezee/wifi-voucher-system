# WiFi Voucher System

A standalone hotspot voucher system. Customers enter a code on a captive-portal page to get online. Admins create plans, generate and print voucher batches, and track sales.

**No npm packages needed.** It runs on Node.js 22.5 or newer and uses the built-in SQLite.

## Features
- **Captive portal** (`/`): a mobile-friendly code entry page with a price list, a live countdown after connecting, and a "check my time" page (`/status`)
- **Vouchers**: 8-character codes like `PT6T-V25V`, with no look-alike characters (0/O, 1/I). The clock starts on first use. Each voucher is locked to one device (by MAC, or by IP if no MAC is given). The same device can reconnect until the time runs out.
- **Admin** (`/admin`): a dashboard with today's revenue and total revenue, active and unused counts, and a 14-day revenue chart
- **Plans**: any duration (minutes to months), a price, and an optional data cap. You can hide plans.
- **Batches**: generate up to 500 vouchers at once and print them as cut-out tickets on A4 (4 per row)
- **Voucher list**: search by code or MAC, filter by status, disable or restore a voucher, reset its device (when a customer changes phone), and export to CSV
- **Security**: signed admin session cookies, a limit of 10 failed code attempts per 10 minutes per IP, and a login limit
- **Install as an app + QR code**: the voucher page can be added to a phone's home screen (Android/Chrome shows an Install button; iPhone shows Add to Home Screen steps), and shows a QR code that opens the page
- **Mobile money (MTN MoMo & Orange Money)**: customers tap "Buy with mobile money", pick a plan, send the money by USSD (*156# / *144#) and enter the transaction ID. You check it against your SMS on the admin **Payments** page and approve; their voucher appears on their screen. Receiving numbers are set on that page. Each transaction ID can only be used once. (Manual confirmation for now; built so automatic MTN/Orange API payments can be added once you have merchant API access.)
- **Announcements**: Admin → **Announce** sends a **banner** (strip across the top) or a **flash popup** (must tap OK) to customers on the Blue Hub pages and installed app. Pages that are open pick it up within ~30 seconds; you choose how long it shows and can end it early.
- **Loading screen**: for anyone who has opened the page before (or installed the app), a Blue Hub loading screen replaces Render's "waking up" page while the free server starts, then opens the page automatically. Buttons and links show a small spinner while the next page loads.
- **Router API** for integrations (see below)

## Run locally
```bash
ADMIN_PASSWORD=yourpassword node server.js
# portal: http://localhost:3000   admin: http://localhost:3000/admin
```

## Settings (environment variables)
| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | `admin123` | Admin login. **Change this.** |
| `OWNER_USERNAME` | `owner` | Control Panel (`/owner`) username (not case-sensitive) |
| `OWNER_PASSWORD` | same as `ADMIN_PASSWORD` | Control Panel password. **Set a different one.** |
| `EMAIL_API_KEY` | (off) | Brevo (`xkeysib-…`) or Resend (`re_…`) API key for sign-up emails |
| `EMAIL_FROM` | (none) | Sender address you verified with Brevo/Resend |
| `EMAIL_FROM_NAME` | business name | Sender name |
| `OWNER_EMAIL` | (none) | Default address(es) for new sign-up alerts (can be changed in the Control Panel) |
| `SESSION_SECRET` | random | Set this so admin logins survive restarts |
| `BRAND_NAME` | `Blue Hub` | Name shown on the portal and tickets |
| `CURRENCY` | `LRD` | Currency label |
| `PORTAL_URL` | `wifi.login` | Address printed on tickets |
| `PUBLIC_URL` | (auto) | Address the QR code opens, e.g. `https://wifi.bluehub.com`. Defaults to the address the page was loaded from |
| `CONTACT_PHONE` | `0880220132` | Phone number shown on the voucher page |
| `CONTACT_PHONE_INTL` | `231880220132` | Same number in international digits (no +), used for the WhatsApp and Call buttons |
| `THEME_PRIMARY` | `#020560` | Main colour (cards, headers, button text) |
| `THEME_ACCENT` | `#ffcc00` | Accent colour (buttons, highlights) |
| `ROUTER_LOGIN_HOSTS` | (none) | Extra router addresses the portal may hand the code to (private/local addresses like 10.x and 192.168.x are always allowed). Protects codes from being sent to outside sites |
| `API_KEY` | (off) | Turns on the router API |
| `DB_PATH` | `./data/vouchers.db` | Location of the SQLite file |
| `PORT` | `3000` | |

## Deploy on Render
1. Push this folder to a GitHub repo.
2. In Render, choose New → Web Service. Set the build command to `true` and the start command to `npm start`.
3. Set `ADMIN_PASSWORD`, `SESSION_SECRET` and `NODE_ENV=production`.
4. **Persistent data:** Render's free instances wipe local files on every deploy or restart. To keep vouchers, add a Render Disk (paid) mounted at `/var/data` and set `DB_PATH=/var/data/vouchers.db`. You can also run it on a small VPS or on a PC at the hotspot site.

## Setting up a copy for a new client
Every copy runs the same code; a client's name, colours, logo and photo are settings, so no code edits are needed.

1. **Copy the code.** Create a new private GitHub repo for the client (or deploy straight from yours) and push this folder to it.
2. **Pick a host.** Anything that runs Node.js 22.5 or newer works: Render, Railway, Fly.io, a VPS, or a PC at the hotspot. Start command `node server.js` (or `npm start`), no build step, no dependencies.
3. **Give it storage that survives restarts.** Mount a persistent disk and set `DB_PATH` to a file on it (e.g. `/var/data/vouchers.db`). Vouchers, payments **and branding uploads** all live in that one file; back it up.
4. **Set the environment variables:**
   - Required: `ADMIN_PASSWORD`, `SESSION_SECRET` (any long random text), `NODE_ENV=production`.
   - Branding defaults: `BRAND_NAME`, `CURRENCY`, `CONTACT_PHONE`, `CONTACT_PHONE_INTL`, `THEME_PRIMARY`, `THEME_ACCENT`.
   - Optional: `PUBLIC_URL` (their domain, for the QR code), `PORTAL_URL`, `ROUTER_LOGIN_HOSTS`, `API_KEY`.
5. **Finish in the admin.** Sign in at `/admin`, then:
   - **Branding:** upload the client's logo (square PNG, 512×512 or bigger) and background photo, and fine-tune name/colours with live preview. App icons, the iPhone icon and the QR logo are made from the logo automatically. Anything saved here overrides the env defaults; "Reset to defaults" goes back to them.
   - **Plans:** set their prices and durations.
   - **Payments:** set their MTN MoMo / Orange Money receiving numbers and names.
6. **Check it:** open the portal on a phone, buy a test voucher, and approve it in Payments.

Tip: if the host has no persistent disk (e.g. Render free plan), put the branding in the env variables so it survives restarts; logo/photo uploads need a disk.

## Control Panel: hosting voucher sites for clients
One deployment can host many clients, each with their own voucher site at `yoursite.com/<name>/`.

- **Business landing page** at `/business`: features, supported routers, live plan prices, FAQ, a "find my site" sign-in and the sign-up form, all on one page. Share this link with businesses.
- **MikroTik in one paste ("fetch" mode, the default for new MikroTik routers)**: the router collects voucher codes from Blue Hub every minute over HTTPS, so it works behind Starlink and on the free plan, with no RADIUS server. On the router page, fill in the ports, copy the setup script, paste it into WinBox → New Terminal. It sets up the hotspot, the walled garden, the Blue Hub sign-in page and a 1-minute sync. The router reports who is online: that starts each voucher's clock, locks it to the device and counts data. Disabled and finished codes are removed from the router; plan speed limits become hotspot user profiles. A green light shows when the router is in touch.
- **Branding images**: the logo and background photo are cropped in the browser before upload (drag to move, zoom slider; the logo shows the round-icon circle). 25 ready-made backgrounds (8 gradients, 9 patterns, 8 illustrated landscapes) in `public/wallpapers`, open to every plan.
- **Live demo** at `/demo/` (customer page) and `/demo/admin/try` (admin area, no password): a sample business, *Seaside Café WiFi*, with realistic sales, vouchers, MoMo orders, staff and a reseller. Visitors can open every page but can't change anything, and the sample data is rebuilt every day. It replaces the free trial (free days on approval default to 0; you can still set some in Plans & settings). The demo doesn't appear in your client list or totals.
- **Backup & restore** (Control Panel → Backup): download one file with all data (every site, client, voucher, sale and setting) and restore it later. On the free Render plan data is wiped on restart, so download a backup daily.
- **Renewals by MoMo**: clients renew from Admin → Account. They send the amount to your MoMo number (set in Plans & settings), enter the transaction ID, and you confirm it under *Payments to confirm* on the Overview. Confirming extends their site (and changes plan if they picked another one). Expired clients can still sign in to renew.
- **Reminders**: clients see a banner 7 days before their plan ends. The Overview lists sites *Due for renewal* with a one-tap WhatsApp reminder.
- **Contact page** at `/contact`: call, WhatsApp and a message form. Messages arrive in the Control Panel under **Messages**, with a count of new ones, call / WhatsApp / email buttons, and mark-handled or delete.
- **Clients sign up** at `/business` or `/signup`: business name, the address they want, contact, plan and an admin password. Their site is created but stays offline until you approve it.
- **You manage everything at `/owner`** (sign in with `OWNER_PASSWORD`):
  - approve or reject sign-ups, choosing the plan and a free trial or paid period
  - record payments (extends the paid-until date), set the date by hand, change plan, suspend / reactivate, delete
  - you're admin on **every** site while signed in here: Blue Hub's and every client's admin pages open without their passwords (a yellow banner shows when you're inside a site)
  - **Sites:** a directory with a direct link to every part of every site: customer pages, reseller portal, each admin section, team, activity, export
  - **Activity:** the activity logs of all sites in one list, filterable by site
  - **Billing:** every payment clients have made to you
  - **Email notifications** (Plans & settings): alerts to you when a client signs up, and emails to the client when their sign-up is received, approved or rejected. Each can be switched on or off; there's a test button and a log of recent emails. Emails go through Brevo's or Resend's web API (Render's free plan blocks normal SMTP email)
  - sales today and in total for every site, plus your own income from clients
  - **Plans & settings:** names, monthly prices and features of the Basic / Standard / Pro plans (custom colours, own logo & photo, mobile money, announcements), billing currency, free-trial length and the contact number shown to clients
- **Each client** gets the full admin (vouchers, printing, payments, plans, branding) at `/<name>/admin`, an Account page with their plan, renewal button and password change, and their own router API key.
- When a site expires or is suspended, customers see "not available" and the client's admin explains why. Nothing is deleted; paying again brings it straight back.
- Each client's data is in its own file (`tenants/<name>.db` next to `DB_PATH`); the panel's records are in `platform.db`. **Use a persistent disk**, or every client site is lost when the server restarts.
- Blue Hub (your own site) stays at the root address with all features.

## Team: cashiers, resellers and the activity log
Admin → **Team** (on client sites: Standard plan for cashiers, Pro for resellers).

- **Cashiers** sign in on the normal admin page with their username. They can generate and print vouchers, check mobile money payments and reset a voucher's device. They can't see revenue, change plans, prices, branding or payment numbers, disable vouchers or export. Switching a cashier off signs them out at once.
- **Resellers (agents)** pay you upfront. You record the money as a top-up; they sign in at `/agent`, buy vouchers from their balance at your price minus their commission, and print them. Their vouchers count as sold (at the price they paid). You can correct a balance (with a reason), change commission, set a new password or switch them off.
- **Activity log** records sign-ins, failed sign-ins, vouchers generated, disabled or reset, payments approved or rejected, settings changes, top-ups and reseller purchases, with who did it and when. Visits by you from the Control Panel show as "Platform owner".

## Connecting it to your router
Admin → **Router** → **+ Add router**: give it a name and location, pick the brand, then fill in its connection details (controller address, logins, notes…) and follow the steps shown (they include that router's own sign-in address `/r/<id>/`, the RADIUS secret, its NAS-Identifier and the walled-garden entry). Add as many routers as you like; each can be tested, switched off or removed, and shows its last activity. Every site (Blue Hub and each client) has its own routers.

| Router | How it connects | Works on web-only hosting (Render) |
|---|---|---|
| MikroTik RouterOS hotspot | Code posted to the router (PAP or CHAP); router checks it with our RADIUS, or codes are pushed as hotspot users via the REST API (RouterOS v7) | users mode: yes · RADIUS mode: needs RADIUS |
| TP-Link Omada (EAP/gateway, OC200/OC300, software or cloud controller) | External Portal Server; we authorise the client through the controller's hotspot API | Yes |
| Ubiquiti UniFi (UniFi OS consoles or Network Application) | External Portal Server; `authorize-guest` through the Network API (API key or local admin) | Needs a fixed IP (UniFi only accepts an IP) |
| Cisco Meraki (click-through splash) | Customer sent to Meraki's grant URL with the voucher's duration | Yes |
| OpenWrt / openNDS (GL.iNet etc.) | FAS: customer sent to openNDS `authaction` | Yes |
| CoovaChilli (Teltonika RUT/RUTX, OpenWrt CoovaChilli, DD-WRT) | UAM logon with the (UAM-secret encoded) code; RADIUS | Needs RADIUS |
| pfSense captive portal | Custom portal page (downloadable) → login posted to `$PORTAL_ACTION$`; RADIUS | Needs RADIUS |
| Fortinet FortiGate / FortiAP | External portal → post to `fgtauth` with `magic`; RADIUS | Needs RADIUS |
| HPE Aruba Instant / Instant On / Central | External captive portal → `cgi-bin/login`; RADIUS | Needs RADIUS |
| Ruckus Unleashed / ZoneDirector / SmartZone | Hotspot (WISPr) → post to the controller `:9997/login`; RADIUS | Needs RADIUS |
| Cambium cnPilot / XV / cnMaestro | External hotspot → `hotspot_login.cgi` with `ga_Qv`; RADIUS | Needs RADIUS |
| Any other RADIUS router (Grandstream, Ruijie/Reyee, Zyxel, …) | Customers type the code on the router's own page; RADIUS | Needs RADIUS |

**RADIUS server:** built in. Set `RADIUS_PORT=1812` (accounting uses 1813) on hosting that allows UDP (a VPS, or a PC at the site) and open those ports. Optional: `RADIUS_PUBLIC_HOST` (the address routers should use), `PUBLIC_IP` (shown for UniFi). Each site has its own shared secret and NAS-Identifier, so one server can serve many clients' routers. Codes are username = password; replies include `Session-Timeout` (time left), and devices are locked to the first MAC that uses a code.

**Safety:** codes are only ever posted to private network addresses or the vendor's own login host, never to an address supplied in a link. Controller passwords and API keys are stored encrypted (`ROUTER_KEY`, or `SESSION_SECRET`). If a router or controller refuses, the customer is told and their code stays unused. Admin → Router shows recent router events and has a **Test connection** button for Omada, UniFi and MikroTik.

## Files
- `server.js`: routes, authentication and the API
- `db.js`: database schema and voucher logic
- `views.js`: HTML pages
- `public/style.css`: styles
- `qr.js` + `vendor/qrcode/`: QR code generator (MIT, see its LICENSE)
- `public/sw.js`: service worker (installable app + loading screen while the server wakes)
- `loading.js`: the loading screen
- `annviews.js`: the admin Announce page
- `payviews.js`: mobile money purchase pages and the admin Payments page
- `brand.js`: branding settings, uploaded logo/photo, themed stylesheet
- `brandviews.js`: the admin Branding page
- `tenant.js`: which client site a request belongs to, plan features
- `platform.js`: Control Panel records (clients, plans, payments)
- `auth.js`: password hashing
- `mailer.js` + `emails.js`: sending email (Brevo/Resend) and the sign-up messages
- `staffviews.js`: Team pages and the reseller portal
- `routers.js` + `routerviews.js`: router integrations and the Router page
- `radius.js`: the built-in RADIUS server
- `ownerviews.js`: Control Panel, sign-up and client Account pages

## Tests
Run `./tests/run.sh`. It starts a temporary server with an empty database and runs the end-to-end checks (vouchers, device lock, admin, mobile money, security). Nothing touches your real data.
