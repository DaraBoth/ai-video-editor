# STORYBOARD.md — Daraboth Vong Portfolio Tour

## Concept

**Message:** A software engineer from Cambodia crossed the world to Seoul — and now builds the digital future, one AI teammate at a time.
**Arc:** Reveal — the viewer is invited into a personal solar system: Cambodia origin → Seoul craft → AI-native projects → open collaboration.
**Audience:** Developers, tech recruiters, potential collaborators — watching on desktop or LinkedIn/Twitter feed embed.
**Brand voice:** Cosmic, precise, quietly confident. The poetry of a traveler who codes. Not loud. The silence between stars is part of the message.
**Why this matters now:** Daraboth's portfolio is genuinely unusual — AI agents as first-class "teammates" is the hook.

**Format:** 1920×1080 landscape
**Duration:** ~30s (matched to VO)
**Pacing: Arc** — slow, atmospheric opener → building middle with identity beats → punchy project flex → resolved cinematic close. 5 beats.
**Audio:** Kokoro TTS voiceover + minimal ambient underscore. No music clashing with narration.
**VO direction:** Calm, deliberate, male voice. Not hype. Measured — like a quiet astronomer narrating a documentary. Economy of words.
**Style basis:** DESIGN.md — deep space dark, Unbounded display, mint-on-black palette, orbital geometry.
**Narration start:** 1.2s (after the first visual lands — the viewer sees the space canvas, then the voice enters)
**Rhythm:** slow-slow-MEDIUM-MEDIUM-SHADER-close

---

## Available Shader Transitions

- **domain-warp** (installed: `domain-warp-dissolve` block) — organic liquid dissolve. Use for the hero-to-identity transition.
- **gravitational-lens** (installed: `gravitational-lens` block) — spacetime lens warp. Use for the CTA closer.
- Max 2 shader transitions total.

---

## Asset Audit

### contact-sheet.jpg (assets)
1. **og-image.jpg** — dark teal-on-black card, "DARABOTH UNIVERSE / I build digital teammates. / Daraboth Vong · Software Engineer · Seoul". The tagline is the brand's primary self-description in image form. Strong accent: teal `#7EF0C8` on deep black. USE → Beat 1 as ambient depth layer behind hero kinetic type.

### contact-sheet.jpg (svgs)
2. **svg-31e75e3d.svg** — LinkedIn icon (Phosphor). SKIP — decorative social icon; too small for a video beat.
3. **svg-c7ff60fd.svg** — Email/envelope icon (Phosphor). SKIP — decorative social icon.
4. **svg-cc57256b.svg** — Radio/signal broadcast icon (Phosphor). SKIP — decorative social icon.
5. **svg-eb85e863.svg** — GitHub cat icon (Phosphor). SKIP — decorative social icon.

**Brand defaults floor:** og-image.jpg earned a place as ambient depth in Beat 1. All SVGs are social decorations — appropriately skipped. The brand's visual identity lives in its typography and space aesthetic, not in captured imagery. Brand mark ("DARABOTH" wordmark in Unbounded ALL CAPS) will appear in Beat 1 opener and Beat 5 closer.

### Final asset table

| Asset | Type | Where | Role |
|-------|------|--------|------|
| og-image.jpg | Image | Beat 1 bg layer | Ambient brand art wash (low opacity behind hero type) |
| svg-31e75e3d.svg | SVG (LinkedIn) | SKIP | Too small; social icon only |
| svg-c7ff60fd.svg | SVG (Email) | SKIP | Too small; social icon only |
| svg-cc57256b.svg | SVG (Signal) | SKIP | Too small; social icon only |
| svg-eb85e863.svg | SVG (GitHub) | SKIP | Too small; social icon only |

---

## Blocks Installed

- `domain-warp-dissolve` → shader name: `domain-warp` (use between Beat 2 → Beat 3)
- `gravitational-lens` → shader name: `gravitational-lens` (use between Beat 4 → Beat 5)
- Showcase files deleted.

---

## Beats

---

### BEAT 1 — SPACE AWAKENING / HOOK (0:00–0:06)

**Transition in:** t=0s (opening beat)
**GSAP timeline duration:** 6s

**Concept:** Total darkness. A single orbital ring draws itself from nothing — thin, glowing, elliptical. Then the wordmark SLAMS in letter by letter. The viewer is already inside the solar system before a word is spoken. This is the hook — it needs to land within 1.5s.

**Shot type:** Extreme close-up / wide — the orbit ring fills 90% of the canvas.

**Camera move:** Dolly in — the entire scene scales 1.0 → 1.04 over 6s, creating a slow gravitational pull toward the center.

**Depth strategy:**
- Background: Deep `#05060E`, grain overlay (noise texture, mix-blend-mode: overlay, opacity 0.08)
- Midground: Three orbital ellipse rings in SVG — thin `rgba(236,238,248,0.06)`, drawing themselves via strokeDashoffset → 0
- Foreground: Wordmark "DARABOTH" in Unbounded 700, letter-spacing 8px, #ECEEF8

**Depth parallax:** The rings drift at 0.3× the rate of the wordmark on the dolly push.

**VO cue:** (silence — music only during this beat, VO enters at 1.2s as wordmark settles)

**Visual description:**
Canvas is pure `#05060E`. At 0.0s, a faint grain appears (CSS noise filter, 0.06 opacity). At 0.1s, three concentric ellipses begin drawing (SVG strokeDashoffset, 1.2s each, staggered 0.2s, expo.out). At 0.8s, "DARABOTH" SLAMS in — each letter crashes from y:60 with back.out(2.5) overshoot, 0.05s stagger, 0.55s each. At 1.5s, a horizontal mint hairline draws itself across 60% width (scaleX: 0→1, expo.out, 0.4s). At 1.8s, the subtitle "SOL · DARABOTH SYSTEM · EST. CAMBODIA → SEOUL" fades in below the line (opacity 0→1, y:10→0, 0.5s, power2.out) in Space Grotesk 12px, letter-spacing 3px, color `#666C8F`. Hold with gentle dolly push and orbital rings continuing their silent rotation (CSS rotate animation, 60s full revolution, very slow).

**Composition:**
- Three SVG ellipse rings at angles: 15deg, 0deg, -12deg. Widths: 1400px, 900px, 580px. strokeWidth 1px, color `rgba(236,238,248,0.08)`.
- Grain overlay: `filter: url(#grain)` SVG filter — feTurbulence + feColorMatrix.
- Wordmark: Unbounded 700, 96px (display scale), #ECEEF8, letter-spacing: 8px, centered.
- Hairline: `div` 60% width, 1px height, `background: #7EF0C8`, box-shadow `0 0 12px #7EF0C8`.

**Accents:** `capture/assets/og-image.jpg` — centered, 35% opacity, scale: 1.1, blur(20px), positioned behind the rings as a textural ambient wash. Gives the black a very faint brand blue-teal atmosphere.

**Text Animations:**
- Wordmark "DARABOTH": `letters-slam` (letter-by-letter crash with overshoot)
- Subtitle label: `fade-up-soft`

**SFX:** Deep ambient sub-bass pad enters at 0.0s (already playing when the grain appears). Soft `ping` at 0.8s, volume 0.18, when wordmark slams. Tail bleeds naturally.

---

### BEAT 2 — ORIGIN / THE JOURNEY (0:06–0:12)

**Transition in:** CSS crossfade from Beat 1 (0.6s)
**Transition in at:** 5.4s (of video timeline, so beat starts at 6s)
**GSAP timeline duration:** 6s

**Concept:** Cambodia → Seoul. The journey is the identity. A timeline assembles itself as orbital waypoints — each stop floating in, labeled, connected by a thin glowing path. It feels like plotting a course through space.

**Shot type:** Medium — the timeline occupies 65% of the frame, left-anchored, with a radial coral glow on the right suggesting the Origin planet.

**Camera move:** Parallax pan — the coral radial glow on the right drifts leftward at 0.15× speed while the timeline path draws rightward. Creates depth and direction: you're moving through the journey.

**Depth strategy:**
- Background: Deep `#05060E` + radial-gradient coral glow at right-center (rgba(255,160,110,0.18) → transparent, 600px radius)
- Midground: Vertical timeline path (SVG line, `#FFA06E` stroke, strokeDashoffset → 0)
- Foreground: Three waypoint cards floating in stagger — glassmorphism, coral border

**VO cue:** "I'm Daraboth — grew up in Cambodia, studied CS in Phnom Penh, and crossed the sea to build software in Seoul."

**Visual description:**
A vertical glowing path (SVG line, `#FFA06E`, 2px, glow: 0 0 8px `#FFA06E`) draws itself from top to bottom (strokeDashoffset → 0, 1.0s, power2.inOut). As it passes each waypoint (at 25%, 55%, 85% of path length), a glass card SLIDES in from the left (x: -40px → 0, opacity: 0→1, 0.45s, back.out(1.7)). Each card: glass background `rgba(5,6,14,0.7)`, blur(12px), coral border `rgba(255,160,110,0.25)`, border-radius 12px. Card content: location name in Unbounded 700 14px `#ECEEF8`, year in Space Grotesk `#9AA0BF`. The coral radial glow behind slowly drifts leftward (GSAP x: 0→-60px, 6s, linear), creating a parallax planet effect. After all cards are in, the whole scene breathes: cards gently oscillate y: ±3px, sine.inOut, 2s, yoyo.

**Composition:**
- SVG vertical path: height 400px, centered-left at x: 720px, y: 340px → 740px.
- Waypoint dots on path: 16px circles, `#FFA06E` fill, glow shadow.
- Cards: 280px × 72px each. Three cards for: "Royal University of Phnom Penh / CS · 2017–2021", "Korea Software HRD Center / Seoul · 2022", "KOSIGN — Software Engineer / Seoul · 2022–now".
- Coral radial glow: position right: -200px, center, 800px × 600px radial.

**Accents:** None beyond the radial glow (it's composition, not a captured asset).

**Text Animations:**
- Card institution names: `clip-in-left` (word by word reveal from clip-path)
- Year/date labels: `fade-in` with slight delay

**SFX:** Soft `click-soft` at each card arrival (3× total), volume 0.15. Under narration so kept very low.

---

### BEAT 3 — FORGE / PROJECTS (0:12–0:20)

**Transition in:** `domain-warp` shader (1.0s duration). Transition starts at 11s.
**Transition in at:** 11s
**GSAP timeline duration:** 8s

**Concept:** The workshop world. Three project cards ASSEMBLE like components snapping into a circuit — bottom to top, each with a violet glow pulse when it lands. Then a code snippet types itself in the background. The brand's technical depth becomes visible.

**Shot type:** Close-up — the three project cards occupy 70% of frame, stacked vertically, right of center.

**Camera move:** Dolly in → push combo. Scene starts at scale 1.0. At 4s (midpoint), the camera pushes in (scale 1.0→1.05, 0.5s, power3.out) on the final card landing. Hold at 1.05 for the rest.

**Depth strategy:**
- Background: `#05060E` + violet radial glow upper-center (rgba(168,155,255,0.2) → transparent, 700px radius)
- Midground: Code snippet block (JetBrains Mono, dim `#666C8F` text, typing effect) — occupies left 45% of canvas, 60% height
- Foreground: Three project name cards — vertical stack, right of center

**VO cue:** "I've shipped DineOS — a POS for Cambodian restaurants, TypeFlow AI, and Orbit — mission control for AI agents."

**Visual description:**
At 0.0s, a faint code background appears (JetBrains Mono 13px, color `#3a3e55`, representing pseudo-code): `const agents = await orchestrate(...)` typing itself in. At 0.5s, first card DROPS from above (y: -80px → 0, power2.in, 0.35s then back.out(1.4) 0.25s bounce settle). Violet glow pulses around it (opacity: 0→0.8→0.1, 0.6s). At 1.8s, second card drops. At 3.2s, third card drops with camera push. Each card: glass dark bg `rgba(255,255,255,0.04)`, violet border `rgba(168,155,255,0.2)`, border-radius 16px, padding 20px 28px. Card content: project name in Unbounded 700 22px #ECEEF8 + 1-line description in Space Grotesk 14px `#9AA0BF`. At 5s, an eyebrow label "FORGE · PROJECTS" types in above the cards (JetBrains Mono, 11px, `#A89BFF`, letter-spacing 3px). Hold: cards breathe (opacity cycling 1→0.88, sine.inOut, 1.8s, yoyo, staggered 0.3s between cards).

**Composition:**
- Code background: 900px × 600px div, left side, 5 lines of pseudo-code typing in, opacity 0.35.
- Cards: 480px × 90px each, stacked with 16px gap. Right section (x: 900px center).
- Card glow on arrival: `box-shadow: 0 0 40px rgba(168,155,255,0.35)`, fades to `0 0 10px rgba(168,155,255,0.08)` over 0.8s.
- Eyebrow: absolute top-left of card stack, above the first card.

**Accents:** None.

**Text Animations:**
- Project names: `scale-in` (fast pop, power3.out, each letter independent)
- Descriptions: `fade-up-soft` after the name lands (0.2s delay)
- Eyebrow label: `typewriter` effect (JetBrains Mono character-by-character)

**SFX:** `impact-bass-1` at first card landing (t=0.5s of beat), volume 0.22. Let tail bleed. Two softer follow-ups (`pop`) at second and third card, volume 0.12.

---

### BEAT 4 — NEXUS / AI AGENTS (0:20–0:26)

**Transition in:** CSS crossfade (0.5s)
**Transition in at:** 19.5s
**GSAP timeline duration:** 6s

**Concept:** The machine civilization. Not just projects — Daraboth builds AI agents that act as teammates. This beat is about scale and intelligence: a constellation of agent nodes ASSEMBLES in a network graph, pulsing with data. Teal/mint dominates.

**Shot type:** Wide → pulls to Medium over the beat. Starts with the full network visible (establishing), then zooms in (camera push) on the central node.

**Camera move:** Pull-back to Push — opens wide (scale 1.1, zoomed in on center), then pulls back to 1.0 revealing the full network (scale 1.1→1.0, 1.5s, power2.inOut), then a final push in (scale 1.0→1.06, 0.6s, power3.out) at 4.5s when the tagline appears.

**Depth strategy:**
- Background: `#05060E` + teal radial glow center (rgba(127,240,200,0.12) → transparent, 800px radius)
- Midground: Network graph — nodes (circles) connected by glowing lines, all `#7EF0C8`-family colors
- Foreground: Central node label + tagline

**VO cue:** "I build AI agents — digital teammates that write, build, and publish. The future team is half human, half machine."

**Visual description:**
At 0.0s, a network of 7 agent nodes ASSEMBLES: each node is a 24px circle (`rgba(127,240,200,0.9)`, glow: `0 0 16px #7EF0C8`). Nodes burst in from the center (scale: 0→1, expo.out, staggered 0.12s apart). Between each pair of adjacent nodes, a glowing line draws (SVG path, strokeDashoffset → 0, power2.inOut, 0.4s, staggered after each node). Connecting lines: 1px `rgba(127,240,200,0.25)`. At 1.5s, the camera pulls back (revealing the full graph). Center node is 48px, labeled "NEXUS" in Unbounded 10px ALL CAPS, `#05060E` text on teal fill. Outer nodes are labeled: "WRITE", "BUILD", "PUBLISH", "REVIEW", "DEPLOY", "TEST" in JetBrains Mono 9px. At 3s, all nodes pulse (scale: 1.0→1.15→1.0, 0.8s, sine.inOut) in a wave from center outward. At 4.5s, tagline SLIDES in from right: "Building digital teammates." — Unbounded 700 36px, `#7EF0C8`. Camera pushes in.

**Composition:**
- Network graph: centered at 960×540, nodes positioned in radial layout (6 outer at 220px radius, 1 center).
- Teal glow: radial-gradient `rgba(127,240,200,0.15)` 0% → transparent 100%, 900px × 700px, centered.
- Tagline: absolute bottom-center, y: 680px.
- Pulse wave: GSAP stagger from center node outward, `stagger: { each: 0.1, from: 'center' }`.

**Accents:** None.

**Text Animations:**
- Tagline: `split-words` (each word slides up from clip-path mask, 0.08s stagger between words)
- Node labels: `fade-in` simultaneous with node arrival

**SFX:** Soft `sparkle` at network assembly completion (t=1.2s of beat), volume 0.2. `Chime` at tagline entrance (t=4.5s of beat), volume 0.25.

---

### BEAT 5 — CLOSE / CTA (0:26–0:30)

**Transition in:** `gravitational-lens` shader (1.2s). Transition starts at 24.8s.
**Transition in at:** 24.8s
**GSAP timeline duration:** 4s

**Concept:** The universe collapses to a single point, then EXPANDS into the closing message. The gravitational lens shader creates the collapse effect — then the final frame opens: "Let us build something that outlives the hype." The mint CTA button appears. The brand mark closes the loop.

**Shot type:** Extreme close-up — the tagline fills 80% of the frame. Minimalist. All the energy is in the words.

**Camera move:** Post-shader expansion — scale 0.8→1.0, expo.out, 0.8s (camera opening after the lens effect).

**Depth strategy:**
- Background: `#05060E` + very faint teal glow center (rgba(127,240,200,0.08) → transparent)
- Midground: Main tagline text
- Foreground: CTA button + wordmark lockup

**VO cue:** "Let us build something that outlives the hype."

**Visual description:**
Post-lens shader, the canvas opens from scale 0.8 to 1.0 (expo.out, 0.8s). The tagline "Let us build something that outlives the hype." appears in TWO lines: "Let us build something" (Space Grotesk 400 28px, `#9AA0BF`) then "that outlives the hype." (Unbounded 700 56px, `#ECEEF8`). Each line fades up (y: 20→0, opacity 0→1, 0.6s stagger 0.2s, power3.out). At 1.8s, the CTA button GROWS in from scale 0.6→1.0 (back.out(2.0), 0.5s): pill shape, `linear-gradient(135deg, #9DF5D8, #7EF0C8 55%, #4FD8AB)`, label "CONTACT" in Unbounded 700 12px `#05060E`, letter-spacing 3px, padding 18px 48px. Glow beneath: `box-shadow: 0 0 40px rgba(127,240,200,0.4)`. At 2.5s, "DARABOTH" wordmark appears top-left in Unbounded 700 14px, `#ECEEF8`, letter-spacing 4px — fades in (0.4s). At 3.0s, "Seoul, South Korea" appears bottom-right in Space Grotesk 12px `#666C8F`. Hold: teal glow breathes (opacity drifts 0.08→0.12, sine.inOut, 1.2s, yoyo).

**Composition:**
- Tagline: vertically centered, left-margin 200px. Two-line layout.
- CTA button: centered below tagline, margin-top 48px.
- Wordmark: top-left, y: 40px, x: 60px.
- Geo label: bottom-right, y: 1020px, x: 1800px.

**Accents:** None.

**Text Animations:**
- "Let us build something": `fade-up-soft`
- "that outlives the hype.": `split-words` (word-by-word reveal, 0.06s stagger, faster than Beat 4)
- "CONTACT" button label: immediate — no animation on label, just the button scale-in
- Wordmark: `fade-in`

**SFX:** Soft `chime` at CTA button appearance (t=1.8s of beat), volume 0.28. Let it tail into silence.

---

## Production File Tree

```
videos/vongpichdaraboth/
├── index.html                       root — VO + ambient underscore + beat orchestration
├── DESIGN.md                        brand reference
├── SCRIPT.md                        narration text
├── STORYBOARD.md                    this file
├── narration.wav                    TTS audio (Step 4)
├── transcript.json                  word-level timestamps (Step 4)
├── capture/                         captured website data
│   ├── screenshots/
│   ├── assets/
│   │   ├── og-image.jpg
│   │   ├── svgs/
│   │   └── fonts/
│   └── extracted/
├── compositions/
│   ├── beat-1-awakening.html
│   ├── beat-2-origin.html
│   ├── beat-3-forge.html
│   ├── beat-4-nexus.html
│   └── beat-5-close.html
└── registry/
    └── blocks/
        ├── domain-warp-dissolve/
        └── gravitational-lens/
```
