---
title: License
description: SurgeMedia is distributed under the Business Source License 1.1 — public source code, free production use under USD 500,000 in annual revenue, Apache 2.0 after three years.
---

SurgeMedia is distributed under the **Business Source License 1.1** (SPDX identifier `BUSL-1.1`). The source code is public, but it is not an open source license in the OSI sense — each version becomes open source three years after its release.

## In short

- **Development, testing and evaluation** — free for everyone, whatever your size.
- **Production use** — free, **except** in three cases that require a [commercial license](../pricing/):
  1. **Revenue threshold** — the entity using SurgeMedia (or on whose behalf it is used), together with its affiliates, made more than **USD 500,000** in gross revenue in its last completed fiscal year;
  2. **Competing hosted service** — SurgeMedia, modified or not, is offered to third parties as a hosted media service (media storage “as a service”, headless media CMS…), whatever your revenue;
  3. **Licensed features** — a feature that requires a license key (see below) is used in production without a valid key that covers it, whatever your revenue. Removing or bypassing the key check does not change that.
- **Change license** — each version is released under the **Apache License 2.0** three years after its first publication.

## What is not a competing hosted service

- Using SurgeMedia to store, process or deliver media for **your own** websites, apps, products or services, even when your users upload or view media through them.
- Hosting a **dedicated instance for one client**, solely for that client's own sites, apps or internal use, as part of other services you provide (design, development, maintenance), and not marketed as a standalone media offering. The revenue threshold then applies to both you and your client.

## Features that require a license key

| Feature | Plans | Since |
| --- | --- | --- |
| [Single sign-on](../guides/single-sign-on/) for the administration | Business and above | 0.6.0 |

The key is required for **production use** only: development, testing and evaluation stay free, without a key. Other features reserved for paid plans, such as the audit log export to a SIEM, will be listed here when they ship.

These features are enabled by a license key installed in **Settings › License** or in the `NUXT_LICENSE_KEY` variable, verified on your server without any outside call. Everything else — media management, delivery, API, administration — never depends on a key.

## Front-end libraries

The front-end packages **`@surge-media/client`** and **`@surge-media/vue`** are distributed under the **MIT License**: use, modify and ship them in any project, commercial or not, whatever your revenue. They are not part of the Licensed Work covered by the Business Source License, which applies to the SurgeMedia server (`@surge-media/core`) they connect to.

## Free use: a request, not a condition

If you use SurgeMedia for free, we would love to hear about it. It is what keeps the project going. **This is not a condition of the license**: forgetting it, or not being able to do it (confidentiality, internal tools…), never affects your right to use SurgeMedia.

- **Tell us who you are.** The optional **Register this instance** button in **Settings › License** prepares an e-mail that you review and send yourself; SurgeMedia never sends anything on its own. You can also simply [write to us](mailto:licensing@surgeup.org?subject=We%20use%20SurgeMedia).
- **Mention SurgeMedia** wherever you credit the tools you use (credits page, documentation, blog post, conference talk), with a link to [usesurgemedia.com](https://usesurgemedia.com/).

In return:

- you are notified of **security advisories and major releases**;
- your feedback **weighs on the roadmap**;
- with your **written agreement only**, your organization can be listed among SurgeMedia users. We never publish a name or a logo without it.

## Questions

The [pricing FAQ](../pricing/#faq) answers the most common questions. For alternative licensing arrangements, [contact us](mailto:licensing@surgeup.org?subject=SurgeMedia%20license).

:::caution
This page is a summary without legal value. Only the English text of the [LICENSE](https://github.com/mahmoud-nb/surge-media/blob/main/LICENSE) file is binding.
:::
