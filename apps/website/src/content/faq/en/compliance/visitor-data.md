---
question: "What data does SurgeMedia keep about visitors?"
order: 4
status: available
keywords: ["statistics","analytics","tracking","cookie","consent","ip address","visitors","geoip","country","privacy"]
related:
  - label: "Statistics guide"
    href: "/guides/statistics/"
---
None that identifies them. Since version 0.4.0, SurgeMedia counts what it delivers as **totals** by space and media item, over time: requests, bytes, formats, domain of the displaying site, type of client. No IP address, no browser details and no visitor identifier are kept with these figures, and media are delivered without cookies.

Two options go further, and both are off until you set them up: views and playbacks measured by the front-end components, with no cookie or browser storage, and countries, looked up in a GeoIP database that you install on your own server. In both cases, only totals are stored.

IP addresses are recorded elsewhere, for security: administration sessions, the audit log and your web server's own logs. Have your DPO confirm how all this fits your privacy policy; the installation guide has a paragraph to adapt.
