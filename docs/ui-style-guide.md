# BioAgent UI style guide

Source of truth: `src/app/globals.css`. Do not create a second palette.

## Identity

- Product: 智生云算 / BioAgent
- Feel: calm scientific workbench, neutral surfaces, one green action/status accent.
- No purple/blue "AI" gradients, no glassmorphism, no neon dark mode.
- New screens must look like they were built by the same team as
  `BiomniWorkbench`, `ChatPane` and the existing settings pages.

## Tokens (light)

| Token | Value | Use |
|---|---|---|
| `--background` | `#ffffff` | canvas |
| `--foreground` | `#242628` | primary text |
| `--card` | `#ffffff` | cards, popovers |
| `--secondary` | `#f3f6f7` | secondary surfaces |
| `--muted` / `--muted-foreground` | `#edf0f0` / `#686e73` | muted surfaces / captions |
| `--border` / `--input` | `#e4e8ea` | borders, inputs |
| `--primary` | `hsl(161 93% 30%)` | primary action, active state |
| `--primary-foreground` | `#ffffff` | text on primary |
| `--destructive` | `#e11d48` | errors only |
| `--sidebar` | `#f9fcfc` | sidebar |
| `--rail` | `#eef5f5` | left rail |
| `--radius` | `0.5rem` | base radius |

## Tokens (dark)

Use the existing dark values in `globals.css`; do not hand-pick new dark hexes.
Key accent: `--primary: hsl(158 64% 52%)`, canvas `hsl(160 30% 4.5%)`,
card `hsl(160 22% 8%)`, border `hsl(150 18% 90% / 0.13)`.

## Rules

1. **Semantic classes only.** Use `bg-background`, `text-foreground`, `bg-card`,
   `bg-muted`, `text-muted-foreground`, `border-border`, `bg-primary`,
   `text-primary-foreground`, `text-destructive`. Raw hex is only allowed in
   `globals.css` / chart definitions.
2. **Green is an accent, not a surface.** Do not fill large panels with green.
   Use it for primary buttons, focus rings, active tabs, success/status dots.
3. **Neutral hierarchy first.** Separate regions with the existing border and
   muted surfaces; avoid heavy shadows.
4. **Reuse primitives.** Buttons, inputs, dialogs, tabs, badges and menus come
   from `src/components/ui`. Do not fork a component to change its palette.
5. **Light and dark are both required.** Every new component must be checked in
   both themes; never hard-code white text on a light surface.
6. **Charts** use `--chart-1..5` (green, teal, amber, blue). Do not add a sixth
   arbitrary hue for a new chart.
7. **A1 events** (thinking / execute / observation / solution) keep the same
   neutral card language: muted background, border, monospace only for code.
   Do not color-code every event type; use a small label/icon instead.
8. **Motion** is subtle: 150-200ms ease, no looping glow or gradient animation.

## New UI checklist

- [ ] Uses semantic tokens, no new palette
- [ ] Green only for action/status
- [ ] Light and dark both checked
- [ ] Reuses `src/components/ui` primitives
- [ ] Matches spacing/radius of `ChatPane`/`BiomniWorkbench`
- [ ] No purple/blue AI gradient or glass panel
