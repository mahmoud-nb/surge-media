---
question: "Quels formats de fichiers sont acceptés ?"
order: 7
status: available
keywords: ["format","jpeg","png","webp","avif","gif","mp4","mov","webm","svg","heic","audio","mp3","m4a","ogg","wav","flac","aac","aiff","wma","amr","caf","podcast","pdf"]
---
- **Images** : JPEG, PNG, WebP, AVIF et GIF, jusqu’à 100 mégapixels.
- **Vidéos** : MP4, MOV et WebM ; avec FFmpeg activé, aussi MKV, AVI, 3GP, MPEG-TS, OGV et WMV.
- **Sons** : MP3, M4A, Ogg (Opus, Vorbis, FLAC), WebM, WAV et FLAC, servis sans réencodage ; avec FFmpeg activé, aussi AIFF, WMA, AMR, AAC brut, CAF et les sons Matroska et 3GP, convertis en AAC.
- **Sous-titres et transcriptions** : WebVTT et SRT.

Avec FFmpeg activé, les sons que certains navigateurs ne lisent pas (Ogg, WebM, ALAC) ou lourds à diffuser (WAV, FLAC) reçoivent aussi une **version AAC** lue partout. L’original reste disponible.

Le type est détecté d’après le contenu du fichier, jamais d’après son nom. SVG, HEIC, TIFF et les sons protégés contre la copie sont refusés ; les documents sont prévus.
