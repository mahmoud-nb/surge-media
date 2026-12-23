---
question: "Does SurgeMedia send notifications (webhooks)?"
order: 8
status: available
keywords: ["webhook","event","notification","callback","bus","standard webhooks","signature"]
related:
  - label: "Webhooks guide"
    href: "/guides/webhooks/"
---
Yes, since version 0.3.0. Each project can register up to 20 HTTPS endpoints that receive a signed `POST` when its media change: upload, edit, trash, restore, deletion, and the end of the processing of a video or a sound (success or failure).

Messages follow the open **Standard Webhooks** format: `verifyWebhook()` of `@surge-media/client/server`, or the standard's official libraries, check them in a few lines. SurgeMedia tries again for about 3 days, disables an endpoint that keeps failing and tells the project owners, and keeps a delivery history you can resend from. Internal networks are refused unless the operator opens them.
