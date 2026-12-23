---
question: "Can my users pick media inside my own application?"
order: 9
status: available
keywords: ["picker","media library","select","gallery","lightbox","form field","folder","customer","multi-tenant","delegated token"]
related:
  - label: "Choosing and displaying media"
    href: "/guides/choosing-media/"
  - label: "Limit a token to a folder"
    href: "/guides/security/#limit-a-token-to-a-folder"
  - label: "Playground"
    href: "https://playground.usesurgemedia.com/en/recipes/product-form"
---
Yes, since version 0.5.0, with the Vue components. `SmMediaField` adds a field to a form that shows the selected media and their order; `SmMediaPicker` opens the same picker window from your own button, with folders, search, filters and uploads. `SmGallery` then displays the result to your visitors, with a full-screen lightbox.

If each customer of your application must stay in their own space, give them a folder and issue their token with `folderId`: the server then limits lists, search, uploads and private files to that folder. Components for React and Svelte are planned; the JavaScript client already contains the browsing and selection logic.
