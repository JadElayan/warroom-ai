import numpy as np, wave, sys
SR = 44100; D = 30.0; N = int(SR*D)
L = np.zeros(N); Rr = np.zeros(N)
rng = np.random.default_rng(7)
t_all = np.arange(N)/SR

def add(sig, t0, pan=0.0, g=1.0):
    i = int(t0*SR); j = min(N, i+len(sig))
    if i >= N: return
    s = sig[:j-i]*g
    L[i:j] += s*(1-max(0,pan)); Rr[i:j] += s*(1+min(0,pan))

def env(n, a=0.002, d=0.2):
    tt = np.arange(n)/SR
    return np.minimum(1, tt/a)*np.exp(-tt/d)

def kick(g=1.0):
    n = int(0.45*SR); tt = np.arange(n)/SR
    f = 45 + 110*np.exp(-tt*28)
    ph = 2*np.pi*np.cumsum(f)/SR
    return np.tanh(2.2*np.sin(ph)*np.exp(-tt*7))*g

def hat(d=0.03):
    n = int(0.08*SR); s = rng.standard_normal(n)
    s = np.diff(np.concatenate([[0], s]))  # crude highpass
    return s*env(n, 0.0005, d)*0.25

def blip(f, d=0.04):
    n = int(d*3*SR); tt = np.arange(n)/SR
    return np.sign(np.sin(2*np.pi*f*tt))*env(n, 0.001, d)*0.12

def impact(g=1.0):
    n = int(1.2*SR); tt = np.arange(n)/SR
    sub = np.sin(2*np.pi*(38+60*np.exp(-tt*9))*tt)*np.exp(-tt*2.5)
    nz = rng.standard_normal(n)*np.exp(-tt*14)*0.6
    return np.tanh(1.8*(sub+nz))*g

def click():
    n = int(0.012*SR); return rng.standard_normal(n)*env(n, 0.0003, 0.003)*0.5

def whoosh(dur=0.5, rev=True):
    n = int(dur*SR); tt = np.arange(n)/SR
    s = rng.standard_normal(n)
    # lowpass sweep via moving average of varying width approximated by cumulative smoothing
    s = np.convolve(s, np.ones(8)/8, mode='same')
    e = (tt/dur)**2 if rev else (1-tt/dur)**2
    return s*e*0.5

BEAT = 0.5  # 120 bpm
# intro hits
for t0 in (0.0, 0.75, 1.5):
    add(impact(0.7), t0); add(blip(1760, 0.02), t0, 0.3)
add(whoosh(0.6), 1.8)
# groove sections
def groove(a, b, dense=1.0):
    t = a
    k = 0
    while t < b - 1e-6:
        add(kick(0.9), t)
        for s in range(4):
            ts = t + s*BEAT/4
            if ts < b: add(hat(0.02 if s % 2 else 0.04), ts, pan=(0.3 if s % 2 else -0.3), g=(0.6 if s % 2 else 1.0))
        if k % 2 == 1: # snare-ish noise on backbeat
            n = int(0.2*SR); add(rng.standard_normal(n)*env(n, 0.001, 0.06)*0.35, t)
        t += BEAT; k += 1
groove(2.4, 15.5)
groove(19.0, 26.0)
# data blips, denser in swarm
for t0 in np.arange(2.4, 15.4, 0.0625):
    if rng.random() < (0.35 if t0 < 7 else 0.55):
        add(blip(float(rng.choice([880, 1175, 1320, 1568, 1760, 2093, 2637])), 0.015+rng.random()*0.02), t0, pan=rng.uniform(-0.8, 0.8), g=0.7)
# chips arriving at core: rising tick
for i in range(16):
    add(blip(660+i*80, 0.03), 7.15+i*0.27+0.55, g=1.2)
# sub drone
drone = np.sin(2*np.pi*55*t_all)*0.08 + np.sin(2*np.pi*82.5*t_all)*0.04
mask = ((t_all > 2.4) & (t_all < 26)).astype(float)
L += drone*mask; Rr += drone*mask
# typing
for a, b in ((12.05, 12.6), (13.3, 13.9), (19.25, 19.95), (27.5, 28.25)):
    for t0 in np.arange(a, b, 1/22):
        add(click(), t0 + rng.random()*0.01, pan=rng.uniform(-0.4, 0.4), g=0.8)
# confirmations
for t0 in (13.1, 14.3):
    add(blip(1568, 0.05), t0, g=1.4); add(blip(2093, 0.05), t0+0.06, g=1.4)
# CONFLICT
add(whoosh(0.4), 15.1, g=1.2)
add(impact(1.4), 15.5)
for i in range(8):  # alarm
    t0 = 15.55 + i*0.42
    n = int(0.18*SR); tt = np.arange(n)/SR
    s = np.sign(np.sin(2*np.pi*(988 if i % 2 == 0 else 740)*tt))*env(n, 0.003, 0.12)*0.22
    add(s, t0, g=1.0 if i < 5 else 0.5)
# tension pulse during hold
n = int(3.4*SR); tt = np.arange(n)/SR
add(np.sin(2*np.pi*41*tt)*(0.5+0.5*np.sin(2*np.pi*4*tt))*0.18*np.minimum(1, (3.4-tt)), 15.6)
# resolve chime
for k, f in enumerate((523.25, 659.25, 783.99, 1046.5)):
    n = int(1.4*SR); tt = np.arange(n)/SR
    add(np.sin(2*np.pi*f*tt)*env(n, 0.005, 0.5)*0.18, 20.3+k*0.05)
add(impact(0.6), 19.0)
# montage hits
for t0 in (22.5, 23.08, 23.66, 24.24, 24.82):
    add(impact(0.9), t0); add(whoosh(0.25), t0-0.25, g=0.8)
# end card
add(whoosh(1.0), 25.0, g=1.3)
add(impact(1.3), 26.0)
n = int(4.0*SR); tt = np.arange(n)/SR
pad = sum(np.sin(2*np.pi*f*tt) for f in (110, 164.8, 220, 329.6))*0.05*np.minimum(1, tt/0.3)*np.minimum(1, (4.0-tt)/2.0)
add(pad, 26.0)
add(blip(1760, 0.06), 26.7, g=1.3)

mix = np.stack([L, Rr], 1)
mix = np.tanh(mix*1.3)
mix /= np.max(np.abs(mix))*1.12
fade = np.minimum(1, (D - t_all)/0.6)[:, None]
mix *= fade
out = (mix*32767).astype(np.int16)
with wave.open(sys.argv[1], 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(out.tobytes())
print('ok')
