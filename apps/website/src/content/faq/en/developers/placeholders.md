---
question: "Do images show a preview while they load?"
order: 8
status: available
keywords: ["placeholder","blur","lqip","thumbhash","blurhash","average color","loading","lcp","cls","layout shift"]
related:
  - label: "SDKs and components"
    href: "/reference/sdks/#loading-placeholders"
  - label: "Nuxt Image, Next.js and Astro"
    href: "/reference/image-components/#loading-placeholders"
---
Yes, since version 0.3.0. For each image, and each video or sound with a poster or cover, the server computes its average color and a [ThumbHash](https://evanw.github.io/thumbhash/), a blurred preview that fits in about 30 characters. The API returns both in the `placeholder` field, with no extra request.

The Vue components show the color behind the image while it loads, then remove it: about 30 bytes of HTML per image. The blurred preview is one option away (`placeholder="thumbhash"`, 4 to 6 KiB per image). The client decodes it for the placeholders of Nuxt Image and Next.js. Transparent images never get a color, and the space is reserved from the first paint, so nothing shifts when the image arrives.

Media uploaded before the update get their placeholder in the background, without slowing down delivery.
