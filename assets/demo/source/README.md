# Demo video source

The 30-second demo is drawn on a canvas and rendered frame by frame with Playwright, so it can be re-rendered after edits.

```
npm i playwright @fontsource/space-grotesk
mkdir fonts && cp node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-{500,700}-normal.woff2 fonts/
cp ../../brand/warroom-logo-dark.svg .
node render.js video silent.mp4          # 1080x1920, 30 fps, 30 s
python3 audio.py music.wav               # synthesized soundtrack (numpy)
ffmpeg -i silent.mp4 -i music.wav -c:v copy -c:a aac -shortest warroom-demo.mp4
```

JetBrains Mono and Inter must be installed as system fonts. `node render.js stills 9.5,16.8` writes single frames to `stills/` for checking a scene.
