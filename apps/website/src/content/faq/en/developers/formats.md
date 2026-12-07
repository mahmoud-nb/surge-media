---
question: "Which file formats are accepted?"
order: 7
status: available
keywords: ["format","jpeg","png","webp","avif","gif","mp4","mov","webm","svg","heic","audio","mp3","m4a","ogg","wav","flac","podcast","pdf"]
---
- **Images**: JPEG, PNG, WebP, AVIF and GIF, up to 100 megapixels.
- **Videos**: MP4, MOV and WebM; with FFmpeg enabled, also MKV, AVI, 3GP, MPEG-TS, OGV and WMV.
- **Audio**: MP3, M4A, Ogg (Opus, Vorbis, FLAC), WebM, WAV and FLAC, served without re-encoding.
- **Subtitles and transcripts**: WebVTT and SRT.

The type is detected from the file's contents, never from its name. SVG, HEIC and TIFF are rejected; documents are planned.
