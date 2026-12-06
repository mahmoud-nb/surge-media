---
question: "Is the interface accessible?"
order: 4
status: available
keywords: ["accessibility","wcag","a11y","screen reader","keyboard","contrast","captions","transcript"]
---
The admin interface and the front-end components target **WCAG 2.2 AA**: keyboard navigation, visible focus, screen reader announcements, and contrast checked in both light and dark themes. Every page is audited with axe-core.

For your own websites, SurgeMedia stores alternative text, captions, audio descriptions and transcripts, and its components render them. `SmAudio` shows the transcript of a sound below the player, synchronized with playback (WCAG 1.2.1), and never starts playback on its own.
