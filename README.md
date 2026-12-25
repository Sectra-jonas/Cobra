# COBRA — a modern remake

A modern, cinematic remake of **Cobra** (Ocean Software, 1986; Commodore 64, ZX Spectrum,
Amstrad CPC), the side-scrolling platform shooter based on the Warner Bros. film starring
Sylvester Stallone as Lt. Marion "Cobra" Cobretti.

*Crime is a disease. He's the cure.*

Everything runs in the browser with Three.js. All models, textures, music and sound effects
are generated procedurally at runtime: there are no image, model or audio files.

## Run it

```bash
cd "C:/work/AI Research/Cobra"
python -m http.server 8123
# open http://127.0.0.1:8123/
```

An internet connection is needed for Three.js (jsDelivr) and the fonts (Google Fonts).
It plays in any current browser with WebGL2, on a computer, an iPad or a phone (iOS 16.4 or
later); headphones help. To try it on a phone or tablet, start the server with
`--bind 0.0.0.0` and open `http://<your computer's address>:8123/` on the same Wi-Fi. On a
phone, "Add to Home Screen" gives the full screen without browser bars.

Useful URL switches:

| URL | What it does |
|---|---|
| `/` | Full experience: press any key, intro cinematic, title, game |
| `/?skipintro` | Straight to the title screen |
| `/?level=0` `1` `2` | Jump into a level (0 City, 1 Rural, 2 Factory) |
| `/?level=0&debug` | Draws colliders: ledges green, solids red, ladders yellow, hazards orange |
| `/?level=test` | Primitive test range |
| `/?difficulty=cop\|zombie\|cobra` | Difficulty for direct starts |
| `/?touch` | Force the on-screen touch controls |
| `/?quality=low\|medium\|high\|ultra` | Override the graphics quality |

## Controls

| Action | Keyboard + mouse | Gamepad | Touch |
|---|---|---|---|
| Run | ← → / A D | Left stick / D-pad | Left thumb: the stick appears where it lands |
| Jump (hold for height) | Space, ↑ / W | A | JUMP |
| Climb ladders | ↑ ↓ at a ladder | Stick / D-pad | Stick up / down |
| Drop through a platform | ↓ + Space | Stick down + A | Stick down + JUMP |
| **Strike or shoot** | J / Z / F / left click | X / RT | FIRE |
| Aim | Mouse | Right stick | Drag from FIRE |
| Grenade (hold to aim) | K / X / G / right click | Y / LT | THROW, drag to aim |
| Dodge roll, air dash | Shift / L | B / RB | DODGE |
| Slide | ↓ while running | Stick down while running | Stick down while running |
| **Cold Blood** (when the blue gauge is full) | Q / E / I / middle click | LB | COLD |
| Pause | Esc / P | Start | Button at top right |
| C64 mode (320×200, 16-colour palette, dithered) | F2 | Select | In the settings |

Left Ctrl is not a fire key: together with W it closes the browser tab.

Everything can be adjusted in the settings (title or pause screen): graphics quality, volumes,
aim assist, automatic fire, stick or 8-way pad, size, opacity and side of the touch buttons,
vibration, screen shake, reduced flashing, damage numbers and an FPS readout.

## The rules (faithful to 1986)

- Cobra starts unarmed and **headbutts**. Weapons hide inside **beef burgers**: knife,
  .45 pistol, laser-sighted SMG and the **invincibility pill**.
- Every weapon wears out. The **Quackometer** (a rubber duck) shows how long it lasts. A burger
  with a lesser weapon than the one in hand makes that one as good as new.
- Carrying a tougher weapon brings more of the gang onto the street.
- To clear a section: find **all four burgers**, rescue **Ingrid** (touch her and she
  follows), and take down the **gang quota**. She has to be with you at the way out, and at the
  gate of the Night Slasher's hall.
- If Ingrid is with you, a lethal hit takes her instead of a life: she is snatched away and
  must be found again. Shoot her while she waits for you and she runs off.
- Molten metal costs a good part of your health and throws you back to firm ground. With too
  little health left, or on the hardest difficulty, it kills.
- Enemies from the original: bouncers in shades, knife throwers, gunmen, **bazooka women**,
  **pram-pushing ladies** (jump the pram!), axe men, bikers, bombers and kidnappers.
- 3 lives, a bonus life at 20,000 points and another every 60,000 after that.
- Three playfields: **the City** (night), **the Rural area** (day) and **the Factory**,
  where you confront **the Night Slasher**.

## The fight

- Bare-handed blows chain: headbutt, elbow, spin kick. In the air there is a dive kick, and
  landing on somebody's head works too. A gangster who is reeling can be finished off, which
  gives a little health back.
- A **pale ring** over an attacker means hit first and you interrupt it. **Red fangs** mean
  dodge. Dodge at the last moment and time slows down.
- Fighting fills the blue **Cold Blood** gauge. Set it off and the world slows, except Cobra.
- Variety raises the style rank, from COLD to LETHAL, and with it the score. Every section ends
  with a report and a grade.
- Red drums explode, crates can hold supplies, and thrown knives can be knocked back.
- Some fights lock the street until everybody is down. Later on, some of the gang wear plating
  that has to be cracked first.

## What's new

- In-engine opening cinematic: crime statistics on a typewriter, the '50 Mercury in the
  rain, the laser sight on the lens, and the chrome logo slam.
- Physically based lighting: a pooled dynamic light system for hundreds of neon signs, lamps
  and furnaces, soft shadows, ACES tone mapping, bloom, film grain, chromatic aberration,
  heat haze and colour grading per level.
- Planar reflections on rain-soaked streets with procedural puddles and ripples, plus GPU
  rain, lightning, steam and embers.
- Procedural characters with layered procedural animation, hit reactions and secondary motion.
- A synthesized 80s action score with dynamic intensity layers, and layered synthesized sound
  effects (no samples).
- A three-phase boss fight that ends the way the film does.
- A C64 hi-score table with name entry, three difficulties, level select and saved progress.
- Made for every screen: separate layouts and camera framing for desktop, iPad, phone landscape
  and phone portrait, with touch, gamepad, and keyboard and mouse all complete.
- Four graphics quality levels, picked to suit the device, and a resolution that adapts while
  you play.

## Project layout

```
index.html              page shell, importmap, fonts
src/main.js             boot and flow (press start → intro → title → levels → victory)
src/core/               renderer, textures, materials, particles, light pool, environment (sky,
                        skyline, rain, lightning, wet ground), input, touch controls, audio,
                        settings, quality tiers, platform (pausing, full screen, wake lock)
src/core/post/          post-processing chain and the dynamic resolution
src/actors/             procedural humanoid rig + poses, action moves, character roster, gear
src/props/              procedural props: city, vehicles, rural, factory
src/game/               game loop, physics, player, enemies, Ingrid, boss, pickups,
                        combat, style, destructibles, camera, atmosphere, HUD, menus,
                        intro cinematic, logo
src/game/ui/            menu styles, settings, controls page, loading card, saved progress
src/levels/             level layouts: city, rural, factory, test range
tools/                  prop/character viewers, screenshot and play-test helpers
docs/                   engine conventions
```

## Credits for the original

*Cobra* (1986) was published by Ocean Software. The C64 version was written by Zach Townsend
with graphics by Karen Davies, from an idea by Jonathan Smith. Smith's ZX Spectrum version won
Newsfield's 1987 award for Best Platform Game. Music by Martin Galway. Based on the film
*Cobra* © Warner Bros. This remake is a non-commercial tribute.
