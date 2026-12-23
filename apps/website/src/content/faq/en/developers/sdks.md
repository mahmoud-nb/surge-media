---
question: "Which SDKs and front-end components are available?"
order: 2
status: partial
keywords: ["sdk","javascript","typescript","vue","react","svelte","nuxt","nuxt image","next.js","nextjs","astro","components","library","playground"]
related:
  - label: "SDKs and components"
    href: "/reference/sdks/"
  - label: "Nuxt Image, Next.js and Astro"
    href: "/reference/image-components/"
  - label: "Framework integration"
    href: "/reference/framework-integration/"
  - label: "Playground"
    href: "https://playground.usesurgemedia.com/en"
---
- `@surge-media/client`: a dependency-free JavaScript client (API, image URLs, upload queue), with a provider for Nuxt Image, a loader for Next.js and an image service for Astro, so you can keep your framework's image component;
- `@surge-media/vue`: components to display (`SmImage`, `SmVideo`, `SmAudio`, `SmGallery`…), upload (`SmUploader`) and pick media (`SmMediaBrowser`, `SmMediaPicker`, `SmMediaField`).

Both are published on npm (version 0.3) under the MIT license. To try them without installing anything, the [playground](https://playground.usesurgemedia.com/en) shows each component on the demo’s media, with its props, the generated code (Vue or plain JavaScript) and recipes. React, Svelte and Nuxt packages are planned. For another language, generate a client from the OpenAPI document.
