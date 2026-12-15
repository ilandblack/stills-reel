# stills-reel

Build a 9:16 reel from still frames with one JSON config. Every frame gets a slow zoom or pan, cuts can land on the words of a voice-over, comic speech bubbles pop in on time, and music is ducked under the voice. The output is a 1080×1920 MP4 and a 720p copy for phones.

![A demo reel built from four frames](examples/demo/preview.gif)

I use it to make short vertical videos for social media from AI-generated frames. The config is plain JSON, so an AI agent such as Claude Code or Codex can write and edit it, while the rendering itself is ordinary code with fixed random seeds, so the same config gives the same video.

## Requirements

- Node.js 22 or newer
- ffmpeg on the `PATH`
- Python 3 with Pillow (`pip install pillow`); set `REEL_PYTHON` if it is not `python3`
- For cuts on words: any Whisper build that outputs word timestamps as JSON, for example `mlx_whisper` on Apple silicon or `openai-whisper`

## Quick start

```sh
git clone https://github.com/ilandblack/stills-reel
cd stills-reel
npm install
npm run demo          # examples/demo/out/demo.mp4 and demo-phone.mp4
```

The voice-over demo makes its narration with the macOS `say` command and gets word timings from Whisper:

```sh
npm run demo:voice    # examples/demo/out/demo-voice.mp4
```

Your own reel: put the frames and a `reel.json` in one folder and run `npx tsx stills.ts path/to/reel.json`. All paths in the config are relative to its folder.

## The config

```json
{
  "end": 9,
  "out": "out/reel.mp4",
  "voice": [{ "file": "vo/vo.m4a", "from": 0, "at": 0.3, "lufs": -16, "words": "vo/vo.words.json" }],
  "shots": [
    { "img": "k0.png", "at": 0, "zoom": [1, 1.08] },
    { "img": "k1.png", "at": { "word": "small" }, "x": [0.3, 0.6], "in": { "type": "punch" } }
  ],
  "bubbles": [
    { "text": ["One JSON file"], "at": { "word": "json" }, "to": 3.8, "y": 560, "size": 84 }
  ],
  "beds": [{ "file": "music.mp3", "at": 0, "gain": -6, "duck": 12, "fadeOut": [7.5, 1.5] }]
}
```

Times are in seconds. Wherever a time is expected you can also name a word of the voice-over, `{ "word": "listen" }`, with optional `nth` for a repeated word and `shift` in seconds.

**Shots.** A shot lasts until the next one starts; the last one lasts until `end`.

| Field | What it does |
|---|---|
| `img`, `at` | The frame and when it starts |
| `zoom`, `x`, `y` | Start and end of the move: zoom factor and the focus point as a share of the frame |
| `in` | The transition into this shot: `cut`, `punch`, `whip`, `flash`, `dissolve`, `burn`, `page`, `ripple`, `strobe`, with an optional duration `d` |
| `shake` | A short camera shake at a time or a word: `{ "at", "d", "amp", "decay", "freq" }` |
| `keep` | Boxes `[x0, y0, x1, y1]` that bubbles must not cover while the shot is on screen, such as a face |
| `grade` | Colour correction: `saturation`, `contrast`, `brightness`, `gamma` |
| `soft` | A short flicker inside a longer shot; its cut does not burst the bubbles |

**Bubbles.** They pop in, live and burst; a cut bursts the bubbles of the shot before it.

| Kind | What it draws |
|---|---|
| `bubble` (default) | One speech bubble: `text` lines, `at`, `to`, position `x`, `y`, optional `tail` and `style: "card"` with an `extra` caption |
| `swarm` | Many small bubbles with one word in random places, each one higher than the last |
| `ring` | Labels popping one after another around a centre, such as a head |
| `words` | One bubble per word or short phrase of the voice-over, each bursting when its phrase ends |

Bubbles never overlap each other or a `keep` box: one whose place is taken moves to the nearest free spot. `look: "chat"` draws the replies as incoming chat messages instead of comic bubbles.

**Sound.** `voice` clips are trimmed (`from`, `to`), placed at `at` and normalised to `lufs`. Word timings from the recogniser are snapped to the waveform, because recognisers drift by up to 0.4 seconds. `beds` are music and ambience, ducked under the voice when `duck` is set. `pop` adds a sound on every bubble pop. A reel without a voice-over (`"voice": []`) gets a silent track under the beds.

**Tag.** `tag: { "text": "@yourhandle" }` shows a small label in the corner and a big one over the final card.

Every field is described in the comments at the top of `stills.ts` and in its types.

## How it works

`stills.ts` resolves all times, plans the shots and builds one ffmpeg filter graph: each frame is upscaled 2× for a smooth `zoompan`, then the shots are joined with `xfade` transitions or plain cuts. `bubbles.py` draws the bubble layer with Pillow as a transparent video, and ffmpeg lays it over the shots and mixes the sound.

## Licence

The code is under the MIT licence. The Pangolin font in `fonts/` is under the SIL Open Font License 1.1 (`fonts/OFL.txt`). The demo frames were drawn by a script for this repository.

## Who made this

I'm Iland Black, an AI-Native Product Engineer. I build AI agents, Telegram bots and LLM integrations for businesses. More at [iland.mysane.org](https://iland.mysane.org/en/) and [ai.mysane.org](https://ai.mysane.org/en/); Telegram [@SynthesizeMe](https://t.me/SynthesizeMe).
