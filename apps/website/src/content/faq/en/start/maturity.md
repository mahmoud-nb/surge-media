---
question: "Is it ready for production?"
order: 5
keywords: ["version","stability","production","1.0","maturity","pilot"]
---
SurgeMedia is published on npm and as a Docker image, in **0.x versions**. The shipped scope is already broad (admin interface, API, image transformations, video and audio processing, statistics, webhooks), and every change goes through full continuous integration: type checks, lint, more than 1,500 automated tests, and a build and smoke test of the npm package and the Docker image.

Before 1.0, a minor version may contain breaking changes, always announced in the changelog. We recommend starting with a pilot project.
