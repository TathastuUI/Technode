# Infinity Transcode, by TechNode Studio
Run locally: install Node 18+ and FFmpeg, then `node server.js` and open http://localhost:3000
Deploy: use the Dockerfile on any container host (Render, Railway, Fly.io, a VPS). Serve it over HTTPS.
Environment: PORT (default 3000), MAX_JOBS (simultaneous encodes, default 2).
Disk: allow several GB of temporary space. Set any reverse proxy's upload limit to 500 MB.
Before making it public: add rate limiting or a login.
Not included: in-browser (FFmpeg.wasm) encoding, hardware encoding, resumable uploads, offline mode, HDR-to-SDR tone mapping.
