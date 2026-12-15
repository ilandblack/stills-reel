"""The bubble layer of stills.ts: one transparent 1080x1920 video (.mov, PNG codec) with every bubble
animated — it pops in (scale 0 → 1.12 → 1), lives, pops out (grows and fades) — plus a list of pop times on stdout.

    python -I bubbles.py <out.mov> '<json {fps, end, items}>'   → prints {"pops": [t, ...]}

Items (times already resolved to seconds by stills.ts):
  {"kind": "bubble", "text": [lines], "at", "to", "x"?, "y", "size"?, "tail"?: [base x, tip x, tip y], "style"?: "card", "extra"?}
  {"kind": "swarm", "text": "psst", "at", "to", "count"?: 10, "area"?: [x0, y0, x1, y1], "size"?: 40, "seed"?: 7}
      many small bubbles in random places, each one higher than the last, each pops in and bursts
  {"kind": "ring", "texts": [..], "at", "to", "center"?: [x, y], "radius"?: [rx, ry], "size"?: 56, "life"?: 0.55, "hold"?: false}
      labels popping one after another around a centre (a head), clockwise from the top, each bursting after `life`;
      hold: they pile up and all burst together at `to` (the last one appears `life` before it)
  {"kind": "words", "items": [{"text", "at"}], "to", "area"?: [x0, y0, x1, y1], "size"?: 64, "seed"?: 3}  (\\n in a text breaks the line)
      one bubble per word or short phrase, popping in on its time, rising, the previous one bursting
Look "chat": the replies are drawn as incoming chat messages (white bubble, soft shadow, the time in grey), one on
screen at a time, the new one sliding in from below; cards, swarms and rings stay as they are.
Tag (optional, drawn over every bubble): {"tag": {"text", "end", "y", "where"?}} — a handle or short label half-transparent in the top-left
corner until `end`, then a big card-style badge (its top at `y`) fading in at `end` and staying to the end.
The font: fonts/Pangolin-Regular.ttf next to the config (cwd) or in this folder; Pangolin is OFL, with Cyrillic.
"""
import json
import math
import os
import random
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont

W, H = 1080, 1920
HERE = os.path.dirname(os.path.abspath(__file__))
FONT = next(
    (p for p in ('fonts/Pangolin-Regular.ttf', os.path.join(HERE, 'fonts/Pangolin-Regular.ttf')) if os.path.exists(p)),
    '/System/Library/Fonts/Supplemental/Comic Sans MS.ttf',
)
POP_IN, POP_OUT = 0.17, 0.18
LOOK = None   # "chat": replies as chat messages (see the docstring)
CHAT_FONT = next((p for p in ('/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf') if os.path.exists(p)), None)


def chat_sprite(lines, size, time='18:42'):
    """An incoming chat message: white rounded bubble, soft shadow, tail at the bottom left, the time in grey."""
    from PIL import ImageFilter
    s = 2
    size = int(size * 0.72)
    f = ImageFont.truetype(CHAT_FONT, size * s)
    tf = ImageFont.truetype(CHAT_FONT, int(size * s * 0.5))
    probe = ImageDraw.Draw(Image.new('RGBA', (1, 1)))
    lh = int(size * s * 1.22)
    tw = max(probe.textlength(line, font=f) for line in lines)
    timew = probe.textlength(time, font=tf)
    last = probe.textlength(lines[-1], font=f)
    px, py = int(size * s * 0.62), int(size * s * 0.36)
    gap = int(size * s * 0.4)
    extra_line = last + gap + timew > tw   # the time does not fit after the last line: put it on a line of its own
    bw = int(max(tw, last + gap + timew) + 2 * px)
    bh = int(lh * len(lines) + (lh * 0.55 if extra_line else 0) + 2 * py)
    r = int(size * s * 0.62)
    tail = int(size * s * 0.5)
    m = int(size * s * 0.5)
    im = Image.new('RGBA', (bw + 2 * m + tail, bh + 2 * m), (0, 0, 0, 0))   # room for the tail
    x0, y0 = m, m
    x1, y1 = x0 + bw, y0 + bh

    def shape(d, fill, dx=0, dy=0):
        d.rounded_rectangle([x0 + dx, y0 + dy, x1 + dx, y1 + dy], radius=r, fill=fill)
        d.polygon([(x1 + dx - r * 0.2, y1 + dy - r * 1.1), (x1 + dx + tail, y1 + dy), (x1 + dx - r * 1.2, y1 + dy)], fill=fill)
    sh = Image.new('RGBA', im.size, (0, 0, 0, 0))
    shape(ImageDraw.Draw(sh), (0, 0, 0, 70), 0, int(3 * s))
    im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(5 * s)))
    d = ImageDraw.Draw(im)
    shape(d, (255, 255, 255, 255))
    y = y0 + py
    for line in lines:
        d.text((x0 + px, y), line, font=f, fill=(0, 0, 0))
        y += lh
    d.text((x1 - px * 0.7 - timew, y1 - py * 0.7 - size * s * 0.5), time, font=tf, fill=(150, 160, 170))
    return im.resize((im.width // s, im.height // s), Image.LANCZOS)


def sprite(lines, size, card=False, extra=None, tail=None, round_=False):
    """A bubble drawn at 2x and scaled down: (image, anchor x, anchor y) — the anchor is the bubble's centre."""
    if LOOK == 'chat' and CHAT_FONT and not card and not round_:
        return chat_sprite(lines, size)
    s = 2
    f = ImageFont.truetype(FONT, size * s)
    probe = ImageDraw.Draw(Image.new('RGBA', (1, 1)))
    lh = int(size * s * 1.2)
    tw = max(probe.textlength(line, font=f) for line in lines)
    ef = ImageFont.truetype(FONT, int(size * s * 0.62)) if extra else None
    eh = int(size * s * 0.62 * 1.45) if extra else 0
    pw, ph = (int(size * s * 0.75), int(size * s * 0.45)) if not round_ else (int(size * s * 0.6), int(size * s * 0.38))
    bw, bh = int(tw + 2 * pw), int(lh * len(lines) + eh + 2 * ph)
    lw = max(3, int(size * s / 10))
    pad = lw + 4
    tx = ty = 0
    if tail:  # tail tip relative to the bubble centre, in px at 1x
        tx, ty = tail[0] * s, tail[1] * s
    cw = bw + 2 * pad + 2 * abs(tx)
    ch = bh + 2 * pad + 2 * abs(ty)
    im = Image.new('RGBA', (int(cw), int(ch)), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    cx, cy = cw / 2, ch / 2
    x0, y0, x1, y1 = cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2
    fill = (255, 248, 232) if card else 'white'
    if tail:
        by = y1 - lw if ty > 0 else y0 + lw
        bx = cx + tx * 0.25
        base = max(14 * s, bw * 0.06)
        d.polygon([(bx - base, by), (bx + base, by), (cx + tx, cy + ty)], fill=fill, outline='black', width=lw)
    if round_:
        d.ellipse([x0, y0, x1, y1], fill=fill, outline='black', width=lw)
    else:
        d.rounded_rectangle([x0, y0, x1, y1], radius=min(bh / 2, 64 * s), fill=fill, outline='black', width=lw)
    if tail:
        base = max(14 * s, bw * 0.06) - lw * 1.2
        d.polygon([(bx - base, by), (bx + base, by), (bx + (cx + tx - bx) * 0.12, by + (cy + ty - by) * 0.12)], fill=fill)
    y = y0 + ph
    for line in lines:
        d.text((cx, y), line, font=f, fill='black', anchor='ma')
        y += lh
    if extra:
        d.text((cx, y + 8 * s), extra, font=ef, fill=(90, 70, 50), anchor='ma')
    im = im.resize((int(cw / s), int(ch / s)), Image.LANCZOS)
    return im


def ease_out_back(u):
    c = 1.9
    return 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2


def state(t, a, b):
    """(scale, alpha) of a bubble living from a to b at time t, or None when it isn't on screen."""
    if t < a or t > b + POP_OUT:
        return None
    if t < a + POP_IN:
        u = (t - a) / POP_IN
        return max(0.02, ease_out_back(u)), min(1.0, u * 2.5)
    if t <= b:
        return 1.0, 1.0
    u = (t - b) / POP_OUT
    return 1 + 0.35 * u, 1 - u


def plan(spec):
    """Every bubble as (sprite, centre x, centre y, from, to, drift px/s); pop times for the sound."""
    out, pops = [], []
    global CHAT
    CHAT = []
    for it in spec['items']:
        k = it.get('kind', 'bubble')
        if LOOK == 'chat' and (k == 'words' or (k == 'bubble' and it.get('style') != 'card')):
            chat_items(it, spec, pops)
            continue
        if k == 'bubble':
            size = it.get('size', 56)
            cx = it.get('x', W / 2)
            cy = it['y'] + sprite(it['text'], size, it.get('style') == 'card', it.get('extra')).height / 2   # y: the bubble's top
            tail = (it['tail'][1] - cx, it['tail'][2] - cy) if it.get('tail') else None
            im = sprite(it['text'], size, it.get('style') == 'card', it.get('extra'), tail)
            out.append((im, cx, cy, it['at'], it.get('to', spec['end'] + 1), 0, None))
            if not it.get('silent'):
                pops.append(it['at'])
        elif k == 'swarm':
            rnd = random.Random(it.get('seed', 7))
            n = it.get('count', 10)
            x0, y0, x1, y1 = it.get('area', [120, 500, 960, 1500])
            a, b = it['at'], it['to']
            for i in range(n):
                t0 = a + (b - a - 0.35) * (i / max(n - 1, 1)) ** 0.85
                life = rnd.uniform(0.45, 0.7)
                y = y1 - (y1 - y0) * (i / max(n - 1, 1)) + rnd.uniform(-60, 60)   # each one higher
                x = rnd.uniform(x0, x1)
                size = int(it.get('size', 40) * rnd.uniform(0.75, 1.25))
                im = sprite([it.get('text', 'psst')], size, round_=True)
                out.append((im, x, y, t0, t0 + life, -rnd.uniform(40, 90), (x0, y0, x1, y1)))
                pops.append(t0)
        elif k == 'ring':
            rnd = random.Random(it.get('seed', 5))
            texts = it['texts']
            n = len(texts)
            cx0, cy0 = it.get('center', [W / 2, H * 0.4])
            rx, ry = it.get('radius', [380, 520])
            life = it.get('life', 0.55)
            a, b = it['at'], it['to']
            for i, text in enumerate(texts):
                t0 = a + (b - a - life) * i / max(n - 1, 1)
                t1 = b if it.get('hold') else t0 + life
                ang = -math.pi / 2 + 2 * math.pi * i / n + rnd.uniform(-0.15, 0.15)
                im = sprite([text], it.get('size', 56))
                x = min(max(cx0 + rx * math.cos(ang), im.width / 2 + 20), W - im.width / 2 - 20)
                y = cy0 + ry * math.sin(ang)
                out.append((im, x, y, t0, t1, 0 if it.get('hold') else -30, None))
                pops.append(t0)
        elif k == 'words':
            rnd = random.Random(it.get('seed', 3))
            x0, y0, x1, y1 = it.get('area', [140, 1100, 940, 1700])
            words = it['items']
            y = y1
            side = rnd.choice([-1, 1])
            for i, w in enumerate(words):
                nxt = words[i + 1]['at'] if i + 1 < len(words) else it['to']
                stay = w.get('to', nxt)
                size = w.get('size', it.get('size', 64))
                im = sprite(w['text'].split('\n'), size)
                half = im.width / 2
                side = -side
                cx = (x0 + x1) / 2 + side * rnd.uniform(0.15, 0.32) * (x1 - x0)
                cx = min(max(cx, x0 + half), x1 - half)
                if w.get('new') or y < y0:  # a new phrase starts at the bottom again
                    y = y1
                cy = y - im.height / 2
                y -= im.height * 0.75
                out.append((im, cx, cy, w['at'], stay, -18, (x0, y0, x1, y1)))
                pops.append(w['at'])
    # a bubble never outlives its shot: it has burst by the next cut
    cuts = sorted(spec.get('cuts', []))
    def by_cut(b):
        # a bubble popping in just before a cut (its lead) starts on the cut instead, with the new shot
        near = next((c for c in cuts if 0 < c - b[3] < 0.2), None)
        if near is not None:
            b = (b[0], b[1], b[2], near, max(b[4], near + (b[4] - b[3])), *b[5:])
        nxt = next((c for c in cuts if c > b[3] + 0.05), None)
        return b if nxt is None or b[4] + POP_OUT <= nxt else (*b[:4], max(b[3] + POP_IN, nxt - POP_OUT), *b[5:])
    out = [by_cut(b) for b in out]
    return separate(out, spec.get('keep', [])), pops


GAP = 16
CHAT = []   # the chat feed (look chat): [(sprite, from, to)]
CHAT_RIGHT, CHAT_BOTTOM, CHAT_GAP, CHAT_KEEP, CHAT_MOVE = W - 30, 1690, 14, 1, 0.38


def chat_items(it, spec, pops):
    """Replies as chat messages: one on screen, the new one comes in from below, the previous one slides up and fades."""
    if it.get('kind') == 'words':
        words = it['items']
        for i, w in enumerate(words):
            nxt = words[i + 1]['at'] if i + 1 < len(words) else it['to']
            lines = w['text'].split('\n')
            CHAT.append((chat_sprite(lines, w.get('size', it.get('size', 64))), w['at'], it['to']))
            pops.append(w['at'])
    else:
        CHAT.append((chat_sprite(it['text'], it.get('size', 56)), it['at'], it.get('to', spec['end'] + 1)))
        if not it.get('silent'):
            pops.append(it['at'])


def ease(u):
    u = min(1.0, max(0.0, u))
    return 1 - (1 - u) ** 3


def draw_chat(frame, t):
    live = [m for m in CHAT if m[1] <= t <= m[2] + 0.3]
    for i, (im, a, z) in enumerate(live):
        newer = [m for m in live[i + 1:]]
        lift = sum((m[0].height + CHAT_GAP) * ease((t - m[1]) / CHAT_MOVE) for m in newer)
        rank = sum(ease((t - m[1]) / CHAT_MOVE) for m in newer)
        al = ease((t - a) / 0.18) * min(1.0, max(0.0, CHAT_KEEP - rank)) * min(1.0, max(0.0, 1 - (t - z) / 0.3))
        if al <= 0.01:
            continue
        rise = (1 - ease((t - a) / CHAT_MOVE)) * 40   # the new one slides in from below
        sp = im
        if al < 1:
            sp = im.copy()
            sp.putalpha(sp.getchannel('A').point(lambda v: int(v * al)))
        frame.alpha_composite(sp, (int(CHAT_RIGHT - im.width), int(CHAT_BOTTOM - im.height - lift + rise)))


def box(b):
    """The rectangle a bubble covers over its whole life (with the drift and the pop-out growth)."""
    im, cx, cy, a, z, drift, _ = b
    w, h = im.width * 1.2 / 2 + GAP, im.height * 1.2 / 2 + GAP
    y_end = cy + drift * (z + POP_OUT - a)
    return cx - w, min(cy, y_end) - h, cx + w, max(cy, y_end) + h


def hits(r, q):
    return r[0] < q[2] and q[0] < r[2] and r[1] < q[3] and q[1] < r[3]


FRAME = (40, 40, W - 40, H - 40)


def separate(bubbles, keep=()):
    """No two bubbles on screen at once overlap, and none covers a keep zone of the shot on screen (a face, a plane):
    keep = [{"box": [x0, y0, x1, y1], "from", "to"}]. A bubble whose place is taken moves to the nearest free spot in
    its area (fixed bubbles: anywhere in the frame); fixed ones are placed first, then the others in time order."""
    rnd = random.Random(11)
    band = None
    taken = [(tuple(k['box']), k['from'], k['to']) for k in keep]
    placed = []
    for b in sorted(bubbles, key=lambda b: (b[6] is not None, b[3])):
        im, cx, cy, a, z, drift, area = b
        live = [r for r, f, t in taken if f < z + POP_OUT and a < t]
        x0, y0, x1, y1 = area or FRAME
        if band:
            y0, y1 = max(y0, band[0]), min(y1, band[1])
        hw, hh = im.width * 0.6, im.height * 0.6
        best = None
        for k in range(600):
            x, y = (cx, cy) if k == 0 else (rnd.uniform(x0 + hw, max(x0 + hw, x1 - hw)), rnd.uniform(y0 + hh, max(y0 + hh, y1 - hh)))
            cand = (im, x, y, a, z, drift, area)
            r = box(cand)
            if band and (r[1] < band[0] or r[3] > band[1]):
                continue
            if not any(hits(r, q) for q in live):
                d = (x - cx) ** 2 + (y - cy) ** 2
                if best is None or d < best[0]:
                    best = (d, cand)
                if k == 0 or k > 200:
                    break
        if not best and band:   # no free spot: at least keep it inside the band
            r = box(b)
            dy = max(0, band[0] - r[1]) - max(0, r[3] - band[1])
            b = (im, cx, cy + dy, a, z, drift, area)
        b = best[1] if best else b
        placed.append(b)
        taken.append((box(b), a, z + POP_OUT))
    return placed


def tag_sprites(tag):
    """The corner badge (half-transparent, with its position) and the big final one (centred, top at tag['y'])."""
    f = ImageFont.truetype(FONT, 40)
    probe = ImageDraw.Draw(Image.new('RGBA', (1, 1)))
    # an optional caption next to the handle: in the corner on the same line, under it on the big badge
    where = tag.get('where', '')
    small = f"{tag['text']} {where}".strip()
    b = probe.textbbox((0, 0), small, font=f)
    w, h = b[2] - b[0], b[3] - b[1]
    corner = Image.new('RGBA', (w + 36, h + 34), (0, 0, 0, 0))
    d = ImageDraw.Draw(corner)
    d.rounded_rectangle((0, 0, w + 36, h + 34), radius=22, fill=(0, 0, 0, 90))
    d.text((18 - b[0], 12 - b[1] + 4), small, font=f, fill=(255, 255, 255, 200))
    big = sprite([tag['text']], 76, card=True, extra=where or None)
    # bottom: centred just above the lower edge, under the bubbles
    pos = ((W - corner.width) // 2, H - corner.height - 60) if tag.get('corner') == 'bottom' else (30, 178)
    return (corner, *pos), (big, (W - big.width) // 2, tag.get('y', 1290) - 30)


def render(path, spec):
    global POP_OUT, LOOK
    POP_OUT = spec.get('popOut', POP_OUT)
    LOOK = spec.get('look')
    fps, end = spec.get('fps', 24), spec['end']
    bubbles, pops = plan(spec)
    n = round(end * fps)
    ff = subprocess.Popen(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', f'{W}x{H}',
                           '-r', str(fps), '-i', '-', '-c:v', 'png', '-f', 'mov', path], stdin=subprocess.PIPE)
    blank = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    tag = spec.get('tag')
    corner, big = tag_sprites(tag) if tag else (None, None)
    for f in range(n):
        t = f / fps
        frame = blank.copy()
        for im, cx, cy, a, b, drift, _ in bubbles:
            st = state(t, a, b)
            if not st:
                continue
            sc, al = st
            w, h = max(1, int(im.width * sc)), max(1, int(im.height * sc))
            sp = im.resize((w, h), Image.BILINEAR) if sc != 1 else im
            if al < 1:
                sp = sp.copy()
                sp.putalpha(sp.getchannel('A').point(lambda v: int(v * al)))
            y = cy + drift * (t - a)
            frame.alpha_composite(sp, (int(cx - w / 2), int(y - h / 2)))
        if CHAT:
            draw_chat(frame, t)
        if tag and t < tag['end']:
            if tag.get('corner') != 'none':
                frame.alpha_composite(corner[0], corner[1:])
        elif tag:
            al = min(1, (t - tag['end']) / 0.25)
            sp = big[0] if al >= 1 else big[0].copy()
            if al < 1:
                sp.putalpha(sp.getchannel('A').point(lambda v: int(v * al)))
            frame.alpha_composite(sp, big[1:])
        ff.stdin.write(frame.tobytes())
    ff.stdin.close()
    if ff.wait():
        raise SystemExit('ffmpeg failed')
    return pops


if __name__ == '__main__':
    pops = render(sys.argv[1], json.loads(sys.argv[2]))
    print(json.dumps({'pops': [round(p, 3) for p in pops]}))
