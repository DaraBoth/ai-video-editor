# DESIGN.md — Daraboth Vong Portfolio Brand

## Brand Voice
- **Who**: Daraboth Vong — software engineer from Cambodia, based in Seoul, building AI systems and web products.
- **Tone**: Cosmic, precise, quietly ambitious. Not loud — confident and poetic. "Five worlds. One story." The site frames a personal journey as a solar system.
- **Audience**: Developers, recruiters, collaborators who appreciate craft and depth.
- **Mood**: Dark-space cinematic. Premium but personal. The silence between stars.

---

## Color Palette

| Role | Hex | Usage |
|------|-----|-------|
| **Background** | `#05060E` / `#04060E` | Deep near-black, primary canvas |
| **Primary text** | `#ECEEF8` | Off-white, all headings & labels |
| **Muted text** | `#9AA0BF` | Body copy, captions |
| **Subtle text** | `#666C8F` | Tertiary info |
| **Accent — Mint** | `#7EF0C8` / `#9DF5D8` | Primary accent, CTAs, "One story." heading |
| **Accent — Coral** | `#FFA06E` | Origin planet / warm highlight |
| **Accent — Violet** | `#A89BFF` | Forge planet / purple ring |
| **Accent — Gold** | `#FFD27A` | Chronicle planet |
| **Accent — Blue** | `#7AB5FF` | Signal planet |
| **Radial glow — Blue** | `rgba(122,181,255,0.32)` | Hero background radial gradient |
| **Radial glow — Purple** | `rgba(193,125,255,0.24)` | Upper section atmospheric glow |
| **Radial glow — Teal** | `rgba(46,168,134,0.14)` | Lower section contact glow |

### Key Gradient
- CTA button: `linear-gradient(135deg, #9DF5D8, #7EF0C8 55%, #4FD8AB)`
- Hero background: radial from blue-violet, fading to deep black

---

## Typography

| Role | Font | Size | Weight | Notes |
|------|------|------|--------|-------|
| **Display** | Unbounded | 60px | 700 | letter-spacing: -1.5px, line-height: 66px |
| **Heading** | Unbounded | 30px | 700 | letter-spacing: -0.75px |
| **Body** | Space Grotesk | 18px | 400 | color: `#9AA0BF`, line-height: 1.625 |
| **Label/Link** | Unbounded | 12px | 700 | letter-spacing: 2.4px — ALL CAPS labels |
| **Code/Mono** | JetBrains Mono | — | 400 | technical details |

Google Fonts import: `Unbounded:wght@200..900`, `Space+Grotesk:wght@300..700`, `JetBrains+Mono:ital,wght@0,100..800`

---

## Component Styles

### Glass cards
```css
backdrop-filter: blur(12px);
background: oklab(0.125653 0.0020647 -0.0194308 / 0.7);
border: 1px solid rgba(201, 111, 74, 0.333);  /* warm orange for Origin cards */
border-radius: 20px;
box-shadow: rgba(255,160,110,0.094) 0px 0px 60px 0px, rgba(255,160,110,0.133) 0px 1px 0px 0px inset;
```

### Pill chips (nav)
```css
backdrop-filter: blur(24px);
background: oklab(0.125653 0.0020647 -0.0194308 / 0.7);
border: 1px solid rgba(236,238,248,0.08);
border-radius: 9999px;
box-shadow: rgba(3,4,12,0.6) 0px 8px 30px 0px, rgba(255,255,255,0.06) 0px 1px 0px 0px inset;
```

### CTA Button (mint gradient)
```css
background: linear-gradient(135deg, #9DF5D8, #7EF0C8 55%, #4FD8AB);
color: #05060E;
padding: 16px 40px;
font: 700 13px Unbounded;
letter-spacing: 2px;
```

---

## Layout Principles

- **Dark canvas only** — `#05060E` background always. Never white or light backgrounds.
- **Center-anchored** — content sits center-left, planets orbit to the right.
- **Orbital rings** — thin `rgba(236,238,248,0.08)` elliptical rings suggest planetary orbits.
- **Glow halos** — each planet has a colored radial glow behind it (color = planet's accent).
- **Sparse** — lots of breathing room. Space between elements is as important as the elements.
- **ALL CAPS labels** — section labels like "MY STORY", "PROJECTS" always uppercase, small tracking.

---

## Do's and Don'ts

### ✅ Do
- Use Unbounded for any title that needs to command attention
- Put mint (`#7EF0C8`) on the most important word or CTA
- Fade text in from opacity 0 — nothing snaps in hard
- Keep the background always `#05060E` — all depth comes from radial glows
- Use orbital ellipses as compositional dividers
- Reference the "system" metaphor: planets, orbits, Sol, approach

### ❌ Don't
- Never use a white or light background
- Don't use more than one accent color per scene — pick one planet's color
- Don't use solid fills for section dividers — use glows and gradients
- Don't use any system font — Unbounded / Space Grotesk / JetBrains Mono only
- Don't over-clutter — this site breathes; the video must too
