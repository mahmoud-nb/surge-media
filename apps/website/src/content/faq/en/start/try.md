---
question: "How can I try SurgeMedia?"
order: 6
keywords: ["install","trial","getting started","docker","npm","free","evaluation","demo","playground"]
related:
  - label: "Getting started"
    href: "/guides/getting-started/"
---
Without installing anything, on the [public demo](https://demo.usesurgemedia.com): its sign-in page lists two shared accounts (administrator and editor), and everything is reset every two hours, so upload nothing personal. To try the front-end components, the [playground](https://playground.usesurgemedia.com/en) shows each one on the demo’s media, with its props, the generated code and a few recipes.

On your own servers, in a few minutes, with Docker or npm. It is free for development, testing and evaluation, with no license key and no time limit:

```bash
docker run -d -p 3000:3000 -v surge-media-data:/app/data ghcr.io/mahmoud-nb/surge-media
```

The [getting started guide](../guides/getting-started/) walks through the installation, the first account and the first upload.
