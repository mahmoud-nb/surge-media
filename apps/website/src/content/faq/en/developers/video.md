---
question: "What does SurgeMedia do with videos?"
order: 6
status: available
keywords: ["video","ffmpeg","h264","av1","hls","streaming","subtitles","poster"]
---
On upload, it prepares MP4 and MOV files for instant playback and strips location and device data. It handles poster images and subtitles (WebVTT or SRT).

With FFmpeg enabled, it converts unplayable formats (MKV, AVI…), produces H.264 and AV1 renditions and removes GPS tracks from action cameras, in separate processes. Videos of 30 seconds or more also get **adaptive streaming (HLS)**: up to four renditions, from 1080p to 360p, among which the player picks according to the viewer's bandwidth. Private videos stream through signed links that last the whole playback. Your server can be notified when processing ends (`media.processing.completed` webhook).
