---
title: Statistics
description: "See what your media platform delivers: requests, bandwidth, views and playbacks, countries, CSV export, monthly report and API, with no cookie and no third-party tracker."
---

SurgeMedia counts what it delivers and shows it in the administration: which media are served, how much bandwidth they use, where they are displayed, and which ones nobody requests anymore. The counters stay in your own database: no cookie, no third-party service, no visitor profile. Available since SurgeMedia 0.4.0, in every edition, and turned on by default.

## Where to find them

| Place | What it shows |
| --- | --- |
| **Statistics** page | Every space you can read: totals, chart, most served media, breakdowns, over 24 hours to 12 months |
| **Statistics** tab of a project | The same, for this project |
| Media page, **Delivery (30 days)** block | The last 30 days of this media item, and when it was last served |
| Media lists, **Never served** and **Not served for 90 days** filters | Media you may no longer need |
| **API keys** and **Personal tokens** | Calls made with each credential, by route, status and duration |

Everyone sees only the projects whose media they can read. The API keys of a project are shown to its owners and developers.

## What is counted

- **Requests served**: originals, image transformations, video renditions, posters. A video read in several ranges counts as one request.
- **Bytes sent**: what was actually transmitted, including interrupted downloads.
- **Bandwidth saved**: the difference between the original and the lighter file sent instead.
- **Streaming plays**: each time a player opens an adaptive stream (HLS).
- **304 responses**, refusals (expired link, private media…) and declared robots, each counted separately.
- **Breakdowns**: formats, files served, presets, displaying sites (domain only), countries, refusals, robots, clients.

Administration previews are never counted. Figures are at most one minute behind; on a very large installation, the ranking of the most served media can be up to 5 minutes behind.

:::caution[Behind a CDN]
A CDN answers most requests itself: SurgeMedia only counts those that reach it. To know what visitors actually see, turn on views and playbacks.
:::

## Views and playbacks

The components of `@surge-media/vue` and the JavaScript client can report media that were actually **seen** (at least half visible for one second) and videos or sounds that were **played**, with the progress of each playback. The option is off by default. To turn it on:

```ts
app.use(createSurgeMedia({ baseUrl, projectId, publishableKey, analytics: true }))
```

These figures stay accurate behind a CDN. See [Views and playbacks](../../reference/sdks/#views-and-playbacks) for the options.

## Countries

SurgeMedia can count requests by country. This is optional and off by default: it needs a **GeoIP database**, a file that matches IP addresses with countries. There is nothing to install: you place the file on the server that runs SurgeMedia and give its path. SurgeMedia reads it itself and calls no location service.

The npm package and the Docker image do not include this file: you download it and accept its publisher's license.

### Choose a database

Any country database in MMDB format works. These two are free:

| Database | Account | Updates | Conditions |
| --- | --- | --- | --- |
| [DB-IP Country Lite](https://db-ip.com/db/download/ip-to-country-lite) | None | Monthly, manual download | Attribution (Creative Commons BY 4.0) |
| [MaxMind GeoLite2 Country](https://dev.maxmind.com/geoip/geolite2-free-geolocation-data/) | Free account and license key | Automatic with `geoipupdate` | Attribution, and old versions deleted within 30 days of a new release |

Conditions may change: read them on the publisher's site. City databases work too, but only the country is read from them.

### Install the file

Place it in a folder of the server, outside your application's code, where SurgeMedia is allowed to read it. DB-IP files are compressed, so extract them first:

```bash
sudo mkdir -p /var/lib/GeoIP
gunzip dbip-country-lite-2026-12.mmdb.gz
sudo mv dbip-country-lite-2026-12.mmdb /var/lib/GeoIP/country.mmdb
sudo chmod 644 /var/lib/GeoIP/country.mmdb
```

**With the npm package**, set the path in the environment of the server, then restart it:

```bash
NUXT_ANALYTICS_GEOIP_DB="/var/lib/GeoIP/country.mmdb"
```

**With Docker**, mount the folder read-only and give the path as the container sees it:

```yaml
services:
  surge-media:
    environment:
      NUXT_ANALYTICS_GEOIP_DB: /geoip/country.mmdb
    volumes:
      - data:/app/data
      - /var/lib/GeoIP:/geoip:ro
```

Then run `docker compose up -d`. Mount the folder rather than the file alone: otherwise the container may keep reading the old file after an update.

### Check that it works

**Settings › Statistics** shows, under **Visitor countries**, the database in use and its date. Otherwise, it says why countries are not counted:

| Message | What to do |
| --- | --- |
| No GeoIP database | Set `NUXT_ANALYTICS_GEOIP_DB` and restart the server |
| The file cannot be found | Check the path; with Docker, the one inside the container |
| Not a readable MMDB database | Check that the file is extracted (`.mmdb`, not `.mmdb.gz` or `.csv`), and that SurgeMedia is allowed to read it |

The **Countries** breakdown appears on the Statistics pages after the first requests, within a minute. Earlier requests are not counted afterward. On your own computer, every request comes from a local address, which belongs to no country: it is counted as unknown.

### Keep it up to date

Replace the file: SurgeMedia reads it again within a minute, without a restart. If the new file is unreadable, the previous database stays in use. With MaxMind, [schedule `geoipupdate`](https://dev.maxmind.com/geoip/updating-databases/) and point the variable to the file it writes, `GeoLite2-Country.mmdb`.

### Behind a proxy or a CDN

The country is that of the address SurgeMedia sees. Set `NUXT_TRUST_PROXY` so that it is the visitor's address and not the proxy's, or every request will seem to come from the same country. A CDN also answers many requests itself, and those are not counted.

### IP addresses

The address of each request is looked up in memory, on your server, then forgotten: only the country is added to the totals.

## Most served media

The list shows the first 25 media items, and the button below it shows up to 50 in all. Sort them by requests, bytes sent, views or playbacks, and filter them by type: images, videos or audio. A deleted media item no longer has a type, so it only appears without a filter.

## Export as CSV

**Export as CSV**, on the Statistics pages, downloads the figures of the space and period shown, ready for a spreadsheet. Choose what the file contains:

- **Over time**: one row per hour, day or month, with every counter;
- **Media**: one row per media item served, up to 5,000, in the order and of the type chosen on the page;
- **Breakdowns**: one row per format, preset, site, country and so on.

Columns have the same names as in the API. The separator follows the language of the interface: a comma in English, a semicolon in French.

## Monthly report by email

In **My account**, each user can subscribe to a report sent at the start of each month: requests and bandwidth for the past month, compared with the month before, and the most served spaces and media. It only covers the spaces this user can read, and email must be configured on the installation.

## From your application

A secret key or a personal token with the `stats:read` scope can read the project's statistics:

```bash
curl -H "Authorization: Bearer $SURGE_MEDIA_API_KEY" \
  "https://media.example.com/api/v1/projects/$PROJECT_ID/stats?period=30d"
```

| Route | Content |
| --- | --- |
| `GET /api/v1/projects/{projectId}/stats` | Totals and series |
| `GET /api/v1/projects/{projectId}/stats/media` | Most served media, sorted by `requests`, `bytes`, `views` or `plays` |
| `GET /api/v1/projects/{projectId}/stats/breakdown/{dimension}` | One breakdown: `format`, `target`, `preset`, `referrer`, `country`, `error`, `robot` or `client` |
| `GET /api/v1/projects/{projectId}/media/{mediaId}/stats` | One media item over 30 days |

The interactive API documentation of your installation describes every field. For technical monitoring (response times, queues, memory), use the [Prometheus metrics](https://github.com/mahmoud-nb/surge-media/blob/main/setup.md#141-prometheus-metrics) instead.

## Privacy

- **Never stored**: IP address, cookie, visitor or device identifier, browser details, address of the page that displays the media.
- **Stored**: totals by space (hour, day and month) and by media item (day and month), with the domain of the displaying site, the type of client and, if you installed a database, the country.
- You can stop counting displaying sites or accepting views and playbacks in **Settings › Statistics**; each project can also refuse views and playbacks.
- Hourly totals are kept for 48 hours, daily totals for 90 days and, by default, monthly totals for 13 months.
- An administrator can erase everything, or everything before a date.

The installation guide has a [paragraph to adapt for your privacy policy](https://github.com/mahmoud-nb/surge-media/blob/main/setup.md#713-delivery-and-api-statistics), in English and French.

## Settings

| Variable | Default | Role |
| --- | --- | --- |
| `NUXT_ANALYTICS_ENABLED` | `on` | `off`: nothing is counted and the pages are hidden |
| `NUXT_ANALYTICS_RETENTION_DAYS` | `395` | Number of days monthly totals are kept (30 to 1100) |
| `NUXT_ANALYTICS_TIMEZONE` | `UTC` | Time zone of days and months, such as `Europe/Paris` |
| `NUXT_ANALYTICS_GEOIP_DB` | none | Path to the country database |
