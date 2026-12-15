/**
 * A reel from still frames: slow zoom or pan on every frame, hard cuts (optionally on the words of the
 * voice-over), comic bubbles, voice clips, ambience and music ducked under the voice. One config per reel:
 * `reel.json` next to its frames (all paths in it relative to that folder).
 *
 *   npx tsx tools/reel/stills.ts <reel.json> [out.mp4]     → out.mp4 (1080×1920) and out-phone.mp4 (720p)
 *
 * Config (times in seconds; `at` of a shot or bubble is a number or a word of the voice-over):
 *   { "end": 20, "out": "out/alley-ru.mp4",
 *     "voice": [{ "file": "vo/vo.mp3", "from": 0, "to": 4.6, "at": 1.5, "lufs": -17, "words": "vo/vo.words.json" }],
 *     "shots": [{ "img": "k0.png", "at": 0, "zoom": [1, 1.06], "x": [0.5, 0.5], "y": [0.5, 0.5],
 *                 "in": { "type": "whip", "d": 0.25 }, "shake": { "at": { "word": "psst" }, "d": 0.4, "amp": 18 } }],
 *     "bubbles": [{ "text": ["Psst…"], "at": { "word": "listen" }, "to": 6.2, "y": 40, "tail": [640, 560, 420] }],
 *     "beds": [{ "file": "rain.mp3", "at": 0, "gain": 9, "fadeIn": 0, "fadeOut": [6.4, 1.6], "duck": 20 }] }
 * A shot lasts until the next one's `at` (the last one until `end`). `words` is a `diffusion transcribe` JSON
 * ({segments: [{words: [{text, start, end}]}]}), for example from a local
 * `mlx_whisper <vo> --model mlx-community/whisper-large-v3-turbo --word-timestamps True -f json` (any Whisper with word
 * timestamps works);
 * a word time is the clip's `at` + (word start − `from`) + `shift`. Bubbles are drawn by bubbles.py (Pillow).
 * `in` — the transition into the shot, centred on its cut: cut (default), punch (a zoom jolt in, the cut on its
 * peak), whip (a blurred slide sideways), flash (through white), dissolve, burn (a dissolve under a warm light
 * leak), page (a comic page turns from right to left), ripple (the picture wobbles like water and melts into
 * the next one), strobe (the two shots blink back and forth, faster and faster, five switches, the new one stays under a
 * warm flash). `shake` — a short decaying camera shake inside the shot.
 * `tag` — an optional handle or label over the whole reel (off unless given): small and half-transparent in the
 * top-left corner, then big over the final card from `end` (default: when the last card bubble appears, else 2.5 s
 * before the end) — { "text": "@yourhandle", "end": 19.1, "y": 1290 } (y: the top of the big badge).
 * `look: "chat"` — replies drawn as incoming chat messages instead of comic bubbles.
 * Without a voice-over (`voice: []`) the reel gets a silent track under the beds.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type Word = { text: string; start: number; end: number };
export type At = number | { word: string; nth?: number; shift?: number };
export type Voice = { file: string; from: number; to?: number; at: number; lufs?: number; words?: string };
export type Shot = {
  img: string;
  at: At;
  zoom?: [number, number];
  x?: [number, number];
  y?: [number, number];
  /** The transition into this shot from the previous one. */
  in?: Transition;
  /** Short decaying camera shakes inside the shot, each on its time or word. */
  shake?: Shake | Shake[];
  /** Zones bubbles must not cover while this shot is on screen (a face, a plane): [x0, y0, x1, y1] in 1080×1920. */
  keep?: [number, number, number, number][];
  /** A blink inside a longer shot (a flashback flicker): its cut does not burst the bubbles. */
  soft?: boolean;
  /** Colour correction of the shot (ffmpeg eq): saturation and contrast 1 = as drawn, brightness 0, gamma 1. */
  grade?: { saturation?: number; contrast?: number; brightness?: number; gamma?: number };
};
/** A camera shake: a decaying jolt by default; decay false = an even tremor for `d` seconds; freq scales its speed. */
export type Shake = { at: At; d?: number; amp?: number; decay?: boolean; freq?: number };
export type Transition = { type: 'cut' | 'punch' | 'whip' | 'flash' | 'dissolve' | 'burn' | 'strobe' | 'page' | 'ripple'; d?: number };
/** Bubbles (drawn and animated by bubbles.py): one bubble, a swarm of small ones, labels in a ring, or one bubble per word. */
export type Bubble =
  | { kind?: 'bubble'; text: string[]; at: At; to?: At; x?: number; y: number; size?: number; tail?: [number, number, number]; style?: 'bubble' | 'card'; extra?: string; silent?: boolean }
  | { kind: 'swarm'; text?: string; at: At; to: At; count?: number; area?: [number, number, number, number]; size?: number; seed?: number }
  | { kind: 'ring'; texts: string[]; at: At; to: At; center?: [number, number]; radius?: [number, number]; size?: number; life?: number; hold?: boolean; seed?: number }
  | { kind: 'words'; items: { text: string; at: At; to?: At; new?: boolean; size?: number }[]; to: At; area?: [number, number, number, number]; size?: number; seed?: number };
/** A sound under the reel; `from`: where to start in the file. */
export type Bed = { file: string; at: number; from?: number; gain?: number; fadeIn?: number; fadeOut?: [number, number]; duck?: number };
export type Reel = {
  end: number; out?: string; fps?: number; voice: Voice[]; shots: Shot[]; bubbles: Bubble[]; beds: Bed[];
  /** A sound placed on every bubble pop. */
  pop?: { file: string; gain?: number };
  /** A bubble on a word pops in this much before the word starts, so the eye reads it in time (default 0.12 s). */
  lead?: number;
  /** How long a bubble takes to burst (default 0.18 s ≈ 4 frames). */
  popOut?: number;
  /** The shortest time a bubble stays fully on screen, so even a short word reads (default 0.6 s). */
  minShow?: number;
  /** chat: replies as incoming chat messages instead of comic bubbles. */
  look?: 'chat';
  /** A handle or label over the reel (off unless given). */
  tag?: false | { text: string; where?: string; end?: At; y?: number; corner?: 'top' | 'bottom' | 'none' };
};

/** Word text without punctuation and case (Russian «ё» as «е»): what the config names a word by. */
const norm = (text: string): string => text.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]/gu, '');

/** The reel time of a config time: a number as is, a word through the voice clip that plays it. */
export function resolveAt(at: At, voice: Voice[], words: Word[][]): number {
  if (typeof at === 'number') return at;
  const want = norm(at.word);
  let seen = 0;
  for (const [i, clip] of voice.entries()) {
    for (const word of words[i] ?? []) {
      if (word.start < clip.from || (clip.to !== undefined && word.start >= clip.to)) continue;
      if (norm(word.text) !== want) continue;
      if (seen++ < (at.nth ?? 0)) continue;
      return round3(clip.at + word.start - clip.from + (at.shift ?? 0));
    }
  }
  throw new Error(`the word "${at.word}" is not in the voice-over`);
}

const round3 = (t: number): number => Math.round(t * 1000) / 1000;

/** Transitions that overlap the two shots (an xfade); cut and punch switch on one frame. */
/** strobe: xfade's P runs 1 → 0; the shown shot flips at 30, 55, 72, 85 and 94 % of the transition. */
const STROBE = `custom:expr='if(eq(mod(${[0.3, 0.55, 0.72, 0.85, 0.94].map((q) => `gte(1-P,${q})`).join('+')},2),1),B,A)'`;
/**
 * page: the new page is uncovered from the right edge leftwards; a curled edge (light paper back, wider mid-turn,
 * bent along Y) moves with it and throws a shadow on the old page. All in shares of W and H, so it works on every plane.
 */
const PAGE = (() => {
  const q = '(1-P)';
  const e = `(1-${q}*${q}*(3-2*${q})-0.05*sin(PI*Y/H)*sin(PI*${q}))`; // the turning edge, X/W
  const f = `(0.22*sin(PI*${q}))`; // the curl width
  const back = `if(eq(PLANE,0),205+40*(${e}-X/W)/max(${f},0.001),128)`;
  return `custom:expr='if(gte(X/W,${e}),B,if(gte(X/W,${e}-${f}),${back},if(gte(X/W,${e}-${f}-0.05),if(eq(PLANE,0),A*(0.55+0.45*(${e}-${f}-X/W)/0.05),A),A)))'`;
})();
/** ripple: both pictures wobble like a puddle (strongest mid-way) while one melts into the other. */
const RIPPLE = (() => {
  const q = '(1-P)';
  const m = `(${q}*${q}*(3-2*${q}))`;
  const amp = `(0.04*sin(PI*${q}))`;
  const xs = `clip(X+${amp}*W*sin(Y/H*26+${q}*18),0,W-1)`;
  const ys = `clip(Y+${amp}*0.6*H*sin(X/W*22+${q}*14),0,H-1)`;
  const mix = (p: number): string => `(1-${m})*a${p}(${xs},${ys})+${m}*b${p}(${xs},${ys})`;
  return `custom:expr='if(eq(PLANE,0),${mix(0)},if(eq(PLANE,1),${mix(1)},${mix(2)}))'`;
})();
const XFADE: Partial<Record<Transition['type'], string>> = { whip: 'slideleft', flash: 'fadewhite', dissolve: 'fade', burn: 'fade', strobe: STROBE, page: PAGE, ripple: RIPPLE };
const DEFAULT_D: Record<Transition['type'], number> = { cut: 0, punch: 0.3, whip: 0.25, flash: 0.3, dissolve: 0.35, burn: 0.5, strobe: 0.6, page: 0.6, ripple: 1.2 };

/**
 * A shot in frames. `frames` runs from its cut to the next cut; an overlapping transition adds `pre` frames
 * before the cut and the previous shot `post` frames after it, half of the transition each side, so the
 * transition is centred on the cut and the reel length stays the sum of `frames`.
 */
export type PlannedShot = Shot & { start: number; cut: number; frames: number; pre: number; post: number; next?: Transition };

/** Shots with their cut frame and length; the cuts must go strictly forward. */
export function planShots(reel: Reel, words: Word[][]): PlannedShot[] {
  const fps = reel.fps ?? 24;
  const starts = reel.shots.map((shot) => resolveAt(shot.at, reel.voice, words));
  const half = (t?: Transition): number => (t && XFADE[t.type] ? Math.round(((t.d ?? DEFAULT_D[t.type]) * fps) / 2) : 0);
  return reel.shots.map((shot, i) => {
    const start = starts[i]!;
    const next = starts[i + 1] ?? reel.end;
    const cut = Math.round(start * fps);
    const frames = Math.round(next * fps) - cut;
    if (frames <= 0) throw new Error(`shot ${shot.img}: the next cut ${next} is not after its start ${start}`);
    const nextIn = reel.shots[i + 1]?.in;
    const pre = i === 0 ? 0 : half(shot.in);
    const post = half(nextIn);
    if (pre + post >= frames) throw new Error(`shot ${shot.img}: its transitions are longer than the shot`);
    return { ...shot, start, cut, frames, pre, post, ...(nextIn ? { next: nextIn } : {}) };
  });
}

/** How the shot streams join: [xfade transition, its duration and offset in seconds] or null for a plain concat. */
export function joins(shots: PlannedShot[], fps: number): ({ transition: string; d: number; offset: number } | null)[] {
  return shots.slice(1).map((shot) => {
    const xfade = shot.in && XFADE[shot.in.type];
    if (!xfade) return null;
    const prev = shots[shots.indexOf(shot) - 1]!;
    return { transition: xfade, d: (shot.pre + prev.post) / fps, offset: (shot.cut - shot.pre) / fps };
  });
}

/** The ffmpeg filter of one shot: a 2× upscale (smooth zoompan), the move, punch jolts, whip blur, shake. */
export function shotFilter(input: number, shot: PlannedShot, fps: number, label: string, shakeAt: number[] = []): string {
  const [z0, z1] = shot.zoom ?? [1, 1.06];
  const [x0, x1] = shot.x ?? [0.5, 0.5];
  const [y0, y1] = shot.y ?? [0.5, 0.5];
  const total = shot.pre + shot.frames + shot.post;
  const p = `on/${Math.max(total - 1, 1)}`;
  // punch: the outgoing shot zooms in hard over its last frames, the incoming one starts zoomed and settles
  const m = Math.max(2, Math.round(((shot.next?.d ?? DEFAULT_D.punch) * fps) / 2));
  const mi = Math.max(2, Math.round(((shot.in?.d ?? DEFAULT_D.punch) * fps) / 2));
  const jolt = [
    shot.next?.type === 'punch' ? `*(1+0.45*pow(max(0,on-${total - m})/${m},2))` : '',
    shot.in?.type === 'punch' ? `*(1+0.3*pow(max(0,${mi}-on)/${mi},2))` : '',
  ].join('');
  const z = `(${z0}+(${z1 - z0})*${p})${jolt}`;
  const blur = [
    shot.next?.type === 'whip' ? `,avgblur=sizeX=60:sizeY=1:enable='gte(n,${total - shot.post - 2})'` : '',
    shot.in?.type === 'whip' ? `,avgblur=sizeX=60:sizeY=1:enable='lt(n,${shot.pre + 2})'` : '',
  ].join('');
  let shake = '';
  const shakes = shot.shake ? (Array.isArray(shot.shake) ? shot.shake : [shot.shake]) : [];
  if (shakes.length) {
    const env = (k: number): string => {
      const a = ((shakeAt[k] ?? shot.start) - shot.start + shot.pre / fps).toFixed(3);
      const d = shakes[k]!.d ?? 0.4;
      const fade = shakes[k]!.decay === false ? '' : `*(1-(t-${a})/${d})`;
      return `${shakes[k]!.amp ?? 18}*between(t,${a},${a}+${d})${fade}`;
    };
    const sum = (w: number, fn: string): string =>
      shakes.map((sh, k) => `${env(k)}*${fn}(t*${(w * (sh.freq ?? 1)).toFixed(1)})`).join('+');
    shake = `,scale=1140:2026,crop=1080:1920:x='30+${sum(83, 'sin')}':y='53+${sum(71, 'cos')}'`;
  }
  const g = shot.grade;
  const grade = g
    ? `,eq=saturation=${g.saturation ?? 1}:contrast=${g.contrast ?? 1}:brightness=${g.brightness ?? 0}:gamma=${g.gamma ?? 1}`
    : '';
  return (
    `[${input}:v]scale=2160:3840:flags=lanczos,setsar=1,` +
    `zoompan=z='${z}':x='(iw-iw/zoom)*(${x0}+(${x1 - x0})*${p})':y='(ih-ih/zoom)*(${y0}+(${y1 - y0})*${p})'` +
    `:d=1:s=1080x1920:fps=${fps},trim=end_frame=${total},setpts=PTS-STARTPTS${grade}${blur}${shake},format=yuv420p,setsar=1,settb=1/${fps}[${label}]`
  );
}

/** The keep zones of the shots with the time each shot is on screen (its transitions included). */
export function keepZones(shots: PlannedShot[], fps: number): { box: [number, number, number, number]; from: number; to: number }[] {
  return shots.flatMap((s) =>
    (s.keep ?? []).map((box) => ({ box, from: (s.cut - s.pre) / fps, to: (s.cut + s.frames + s.post) / fps })),
  );
}

/** Bubbles with their times resolved to seconds, as bubbles.py takes them. */
/**
 * Word times snapped to the waveform (the recogniser drifts up to ~0.4 s): `db` is the loudness of the voice file in
 * `hop`-second windows. A start in silence moves forward to where the sound begins (≤ 0.5 s); a start inside the sound
 * moves back to its onset (≤ 0.2 s). An end inside the sound moves on to where it fades (≤ 0.3 s); an end in silence
 * moves back to the last sound (≤ 0.3 s). Voiced = 12 dB over the file's quiet floor. A word never moves into the
 * recognised span of its neighbours (continuous speech has no dips to snap to).
 */
export function snapWords(words: Word[], db: number[], hop: number): Word[] {
  const floor = [...db].sort((a, b) => a - b)[Math.floor(db.length / 10)] ?? -90;
  const voiced = (i: number): boolean => (db[i] ?? -120) > floor + 12;
  const idx = (t: number): number => Math.max(0, Math.min(db.length - 1, Math.round(t / hop)));
  const steps = (s: number): number => Math.round(s / hop);
  return words.map((w, i) => {
    let a = idx(w.start);
    if (!voiced(a)) {
      for (let k = 1; k <= steps(0.5) && a + k < db.length; k++) if (voiced(a + k)) { a += k; break; }
    } else {
      let k = 0;
      while (k < steps(0.2) && a - k - 1 >= 0 && voiced(a - k - 1)) k++;
      a -= k;
    }
    let b = idx(w.end);
    if (voiced(b)) {
      let k = 0;
      while (k < steps(0.3) && b + k + 1 < db.length && voiced(b + k + 1)) k++;
      b += k + 1;
    } else {
      for (let k = 1; k <= steps(0.3) && b - k > a; k++) if (voiced(b - k)) { b = b - k + 1; break; }
    }
    // continuous speech has no dips between words: never move a word into its neighbours
    const prev = words[i - 1];
    const next = words[i + 1];
    const lo = prev ? idx((prev.end + w.start) / 2) : 0;
    const hi = next ? idx((w.end + next.start) / 2) : db.length - 1;
    a = Math.max(a, lo);
    b = Math.min(b, hi);
    return { ...w, start: round3(a * hop), end: round3(Math.max(b, a + 1) * hop) };
  });
}

/** Loudness of an audio file in dB per `hop` seconds (mono, decoded with ffmpeg). */
function loudness(file: string, hop: number, cwd: string): number[] {
  const rate = 16000;
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-ac', '1', '-ar', String(rate), '-f', 's16le', '-'], { cwd, maxBuffer: 1 << 28 });
  const pcm = new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 2));
  const w = Math.round(rate * hop);
  const out: number[] = [];
  for (let i = 0; i + w <= pcm.length; i += w) {
    let sum = 0;
    for (let j = i; j < i + w; j++) sum += pcm[j]! * pcm[j]!;
    out.push(20 * Math.log10(Math.max(Math.sqrt(sum / w), 1) / 32768));
  }
  return out;
}

/** Every played word of the voice-over in reel time. */
export function reelWords(reel: Reel, words: Word[][]): Word[] {
  return reel.voice.flatMap((clip, i) =>
    (words[i] ?? [])
      .filter((w) => w.start >= clip.from && (clip.to === undefined || w.start < clip.to))
      .map((w) => ({ text: w.text, start: round3(clip.at + w.start - clip.from), end: round3(clip.at + w.end - clip.from) })),
  );
}

/**
 * Bubbles with their times resolved to seconds, as bubbles.py takes them. A bubble on a word pops in `lead` before
 * it; a word bubble without its own `to` bursts right after its phrase — the last word before the next bubble.
 */
export function bubbleItems(reel: Reel, words: Word[][]): Record<string, unknown>[] {
  const lead = reel.lead ?? 0.12;
  const minShow = reel.minShow ?? 0.6;
  const at = (t: At): number => resolveAt(t, reel.voice, words);
  const shown = (t: At): number => round3(at(t) - (typeof t === 'number' ? 0 : lead));
  const spoken = reelWords(reel, words);
  const phraseEnd = (from: number, until: number): number | undefined => {
    const ends = spoken.filter((w) => w.start >= from - 0.01 && w.start < until - 0.01).map((w) => w.end);
    return ends.length ? Math.max(...ends) : undefined;
  };
  return reel.bubbles.map((b) => {
    if (b.kind === 'words') {
      const groupTo = at(b.to);
      const starts = b.items.map((w) => at(w.at));
      const items = b.items.map((w, i) => {
        const next = starts[i + 1] ?? groupTo;
        const from = shown(w.at);
        const to = w.to !== undefined ? at(w.to) : Math.min(phraseEnd(starts[i]!, next) ?? next, groupTo);
        return { ...w, at: from, to: round3(Math.max(to, from + minShow)) };
      });
      return { ...b, to: groupTo, items };
    }
    const from = shown(b.at);
    return { kind: 'bubble', ...b, at: from, ...(b.to !== undefined ? { to: round3(Math.max(at(b.to), from + minShow)) } : {}) };
  });
}

/**
 * The username layer as bubbles.py takes it: the corner badge until `end`, the big one from it to the reel end. By
 * default it switches with the last card bubble (the final call to action), or 2.5 s before the end without one.
 */
export function tagSpec(reel: Reel, words: Word[][]): { text: string; where: string; end: number; y: number; corner: 'top' | 'bottom' | 'none' } | null {
  if (!reel.tag) return null;
  const tag = reel.tag;
  const cards = reel.bubbles.flatMap((b) => (b.kind === undefined || b.kind === 'bubble') && b.style === 'card' ? [b.at] : []);
  const end = tag.end !== undefined
    ? resolveAt(tag.end, reel.voice, words)
    : cards.length ? Math.max(...cards.map((at) => resolveAt(at, reel.voice, words))) : reel.end - 2.5;
  const corner = tag.corner ?? 'top';
  return { text: tag.text, where: tag.where ?? '', end: round3(Math.max(0, Math.min(end, reel.end))), y: tag.y ?? 1290, corner };
}

function render(configPath: string, outArg?: string): void {
  const dir = path.dirname(path.resolve(configPath));
  const reel = JSON.parse(readFileSync(configPath, 'utf8')) as Reel;
  const fps = reel.fps ?? 24;
  const snapped = new Map<string, Word[]>();
  const words = reel.voice.map((clip) => {
    if (!clip.words) return [];
    const key = `${clip.file}|${clip.words}`;
    if (!snapped.has(key)) {
      // Whisper JSON names the word `word`, Diffusion names it `text`: both are read
      const raw = (JSON.parse(readFileSync(path.join(dir, clip.words), 'utf8')) as { segments: { words: (Word & { word?: string })[] }[] }).segments
        .flatMap((s) => s.words)
        .map((w) => ({ text: (w.text ?? w.word ?? '').trim(), start: w.start, end: w.end }));
      snapped.set(key, snapWords(raw, loudness(clip.file, 0.01, dir), 0.01));
    }
    return snapped.get(key)!;
  });
  const shots = planShots(reel, words);
  const ovDir = path.join(dir, '.reel-bubbles');
  mkdirSync(ovDir, { recursive: true });
  const layer = path.join(ovDir, 'layer.mov');
  const py = process.env.REEL_PYTHON ?? 'python3';
  const here = path.dirname(fileURLToPath(import.meta.url));
  const spec = {
    fps, end: reel.end, items: bubbleItems(reel, words), keep: keepZones(shots, fps),
    popOut: reel.popOut ?? 0.18, cuts: shots.slice(1).filter((s) => !s.soft).map((s) => s.cut / fps), tag: tagSpec(reel, words), look: reel.look,
  };
  const drawn = execFileSync(py, ['-I', path.join(here, 'bubbles.py'), layer, JSON.stringify(spec)], { cwd: dir, encoding: 'utf8' });
  const pops = (JSON.parse(drawn.trim().split('\n').pop()!) as { pops: number[] }).pops;
  const beds: Bed[] = [...reel.beds, ...(reel.pop ? pops.map((at) => ({ file: reel.pop!.file, at, gain: reel.pop!.gain ?? -12 })) : [])];

  const inputs: string[] = [];
  const graph: string[] = [];
  shots.forEach((shot, i) => {
    const total = shot.pre + shot.frames + shot.post;
    inputs.push('-loop', '1', '-framerate', String(fps), '-t', (total / fps).toFixed(4), '-i', shot.img);
    const shakeAt = (shot.shake ? (Array.isArray(shot.shake) ? shot.shake : [shot.shake]) : []).map((k) => resolveAt(k.at, reel.voice, words));
    graph.push(shotFilter(i, shot, fps, `s${i}`, shakeAt));
  });
  let chain = 's0';
  joins(shots, fps).forEach((join, k) => {
    const next = `s${k + 1}`;
    const out = `j${k}`;
    graph.push(join
      ? `[${chain}][${next}]xfade=transition=${join.transition}:duration=${join.d.toFixed(4)}:offset=${join.offset.toFixed(4)}[${out}]`
      : `[${chain}][${next}]concat=n=2:v=1:a=0,settb=1/${fps}[${out}]`);
    chain = out;
  });
  // burn: a warm light leak over the dissolve, peaking on the cut
  shots.forEach((shot, i) => {
    if (shot.in?.type !== 'burn' || i === 0) return;
    const d = shot.in.d ?? DEFAULT_D.burn;
    const from = (shot.cut / fps - d).toFixed(3);
    graph.push(`color=c=0xffa040:s=1080x1920:r=${fps}:d=${2 * d},format=rgba,` +
      `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='160*clip(1.1-hypot(X-W*0.8,Y-H*0.25)/(W*1.1),0,1)*sin(PI*T/${2 * d})',` +
      `setpts=PTS+${from}/TB[leak${i}]`);
    graph.push(`[${chain}][leak${i}]overlay=eof_action=pass[lk${i}]`);
    chain = `lk${i}`;
  });
  // strobe: a warm flash fading out right where the blinking ends
  shots.forEach((shot, i) => {
    if (shot.in?.type !== 'strobe' || i === 0) return;
    const from = ((shot.cut + shots[i - 1]!.post) / fps).toFixed(3);
    graph.push(`color=c=0xffe2a8:s=1080x1920:r=${fps}:d=0.45,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='235*pow(1-T/0.45,2)',` +
      `setpts=PTS+${from}/TB[flash${i}]`);
    graph.push(`[${chain}][flash${i}]overlay=eof_action=pass[fl${i}]`);
    chain = `fl${i}`;
  });
  graph.push(`[${chain}]format=yuv420p[base]`);
  let last = 'base';
  inputs.push('-c:v', 'png', '-i', layer);
  let n = shots.length + 1;
  graph.push(`[${shots.length}:v]format=rgba[layer]`, `[${last}][layer]overlay=eof_action=pass[bl]`);
  last = 'bl';
  graph.push(`[${last}]format=yuv420p[v]`);

  const st = 'aformat=sample_rates=48000:channel_layouts=stereo';
  const voices = reel.voice.map((clip, i) => {
    inputs.push('-i', clip.file);
    const ms = Math.round(clip.at * 1000);
    const trim = `atrim=${clip.from}${clip.to !== undefined ? `:${clip.to}` : ''},asetpts=N/SR/TB`;
    const tail = clip.to !== undefined ? `,afade=t=out:st=${round3(clip.to - clip.from - 0.2)}:d=0.2` : '';
    graph.push(`[${n++}:a]${st},${trim},afade=t=in:d=0.05${tail},loudnorm=I=${clip.lufs ?? -16}:TP=-2:LRA=7,aresample=48000,adelay=${ms}|${ms}[vo${i}]`);
    return `[vo${i}]`;
  });
  // no voice-over: a silent track, so the beds still have something to mix with
  if (!voices.length) {
    graph.push(`anullsrc=r=48000:cl=stereo,atrim=0:${reel.end}[vo0]`);
    voices.push('[vo0]');
  }
  const keys = beds.filter((bed) => bed.duck).length;
  graph.push(`${voices.join('')}amix=${voices.length}:normalize=0,apad=whole_dur=${reel.end},asplit=${keys + 1}[vo]${Array.from({ length: keys }, (_, k) => `[k${k}]`).join('')}`);
  let key = 0;
  const bedLabels = beds.map((bed, i) => {
    inputs.push('-i', bed.file);
    const ms = Math.round(bed.at * 1000);
    const fadeIn = bed.fadeIn ? `,afade=t=in:st=${bed.at}:d=${bed.fadeIn}` : '';
    const fadeOut = bed.fadeOut ? `,afade=t=out:st=${bed.fadeOut[0]}:d=${bed.fadeOut[1]}` : '';
    const from = bed.from ? `atrim=${bed.from},asetpts=N/SR/TB,` : '';
    graph.push(`[${n++}:a]${st},${from}volume=${bed.gain ?? 0}dB,adelay=${ms}|${ms}${fadeIn}${fadeOut},apad=whole_dur=${reel.end}[bed${i}]`);
    if (!bed.duck) return `[bed${i}]`;
    graph.push(`[bed${i}][k${key++}]sidechaincompress=threshold=0.015:ratio=${bed.duck}:attack=20:release=450[bd${i}]`);
    return `[bd${i}]`;
  });
  graph.push(`[vo]${bedLabels.join('')}amix=${bedLabels.length + 1}:normalize=0,asetpts=N/SR/TB,atrim=0:${reel.end},volume=2dB,alimiter=limit=0.8:level=disabled[a]`);

  const out = path.resolve(dir, outArg ?? reel.out ?? 'out/reel.mp4');
  mkdirSync(path.dirname(out), { recursive: true });
  const ff = (args: string[]): void => void execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args], { stdio: 'inherit', cwd: dir });
  ff([...inputs, '-filter_complex', graph.join(';\n'), '-map', '[v]', '-map', '[a]', '-t', String(reel.end),
    '-c:v', 'libx264', '-crf', '18', '-preset', 'slow', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out]);
  const phone = out.replace(/\.mp4$/, '-phone.mp4');
  ff(['-i', out, '-vf', 'scale=720:-2', '-c:v', 'libx264', '-crf', '23', '-c:a', 'copy', '-movflags', '+faststart', phone]);
  for (const s of shots) console.log(`${s.start.toFixed(2).padStart(6)}  ${(s.frames / fps).toFixed(2)} s  ${s.img}`);
  console.log(`${out}\n${phone}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [config, out] = process.argv.slice(2);
  if (!config) throw new Error('usage: stills.ts <reel.json> [out.mp4]');
  render(config, out);
}
