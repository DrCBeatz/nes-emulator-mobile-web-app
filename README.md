# 8-Bit Pocket

A mobile-first NES emulator web app powered by [JSNES](https://github.com/bfirsh/jsnes). It runs fully in the browser, opens local `.nes` files without uploading them anywhere, and is deployed as a static site on AWS.

Live site: [https://8bitpocket.app](https://8bitpocket.app)

![8-Bit Pocket running Melo-Jellos 2 in Safari](docs/assets/8bitpocket-screenshot.jpg)

## Try It

Try [Hangar — an NES FPS prototype](https://8bitpocket.app/?game=hangar): read the keyboard guide, click **Play Hangar**, then press **Enter** or the on-screen **Start** button at the logo to reach the controls guide. On the guide, choose music with **Left** (off, faster gameplay) or **Right** (on), then press **Start** again. **Select** at the logo opens credits; **B** returns. Alternatively, choose **Hangar** or **Melo-Jellos 2** from **Hosted ROMs**, or use **Open ROM** to load a local `.nes` file from your device; local ROM files stay in the browser and are not uploaded.

The hosted Hangar build is **v0.2.0 — Performance Update**. It includes faster rendering and improved turning/stopping response, distant-soldier floor alignment, and the final-door encounter visibility fix. The title displays **PROTOTYPE 0.2.0**; the level, resolution, soundtrack and controls are unchanged.

## Hangar keyboard controls

The guide appears before Play when opening Hangar’s link or choosing Hangar
from the hosted picker. Use **Controls** to reopen it; the emulator pauses
while the guide covers the screen and resumes on close only if it was running
beforehand.

| Default key | Hangar action |
| --- | --- |
| Up / Down | Walk forward / backward |
| Left / Right | Turn |
| X + Left / Right | Strafe |
| X | Use a nearby door or exit switch (NES A) |
| Z or Y | Fire (NES B) |
| Enter | Begin, pause/resume, retry (Start) |
| Ctrl | Credits at logo; edge-rendering comparison in game (Select) |

Saved custom JSNES keyboard bindings can differ; this guide does not replace
them. Touchscreen players can use the NES controller below the game.

## Technical Highlights

- Added a mobile touch controller layer for D-pad, A/B, Start, Select, Turbo A, and Turbo B input
- Supports both hosted homebrew ROMs and user-selected local ROM files
- Tuned browser audio with runtime sample-rate sync and mono NES channel mixing
- Hardened the mobile Safari experience against accidental zoom, text selection, and touch callouts
- Ships as a static Vite app with no backend runtime
- Deploys to AWS S3 behind CloudFront with ACM HTTPS, Route 53 DNS, and GitHub Actions CI/CD

## Features

- Browser-based NES hardware emulation with JSNES
- Local ROM loading from the user's device
- Hosted ROM picker via `public/roms/manifest.json`
- Direct game links such as `?game=hangar`, with a Play button for audio startup
- Hangar keyboard guide before Play, with a Controls button to reopen it safely during play
- Touch controls modeled after an NES controller
- Turbo A and Turbo B controls for casual mobile play
- Authentic mono audio mix, matching the original NES output
- Runtime audio sample-rate sync for desktop/mobile browser audio devices
- Mobile Safari UX hardening:
  - reduced accidental double-tap zoom
  - disabled text selection and touch callouts
  - controller controls kept inside the controller shell in portrait and landscape
- Static hosting with S3, CloudFront, ACM, Route 53, and GitHub Actions CI/CD

## Architecture

```txt
Vite static app
  -> JSNES browser emulator
  -> local ROM file reader / hosted ROM manifest
  -> S3 private static origin
  -> CloudFront HTTPS distribution
  -> Route 53 custom domain
  -> GitHub Actions build, deploy, and CloudFront invalidation
```

The app has no backend. User-selected ROM files are read locally by the browser and are not sent to the server.

## ROMs

The hosted picker includes **Melo-Jellos 2** and **Hangar**, a custom NTSC NES FPS prototype with a simplified adaptation of Doom’s E1M1. ROM content is separate from the emulator application’s MIT license. Melo-Jellos 2 uses CC-BY-SA 4.0; Hangar grants MIT for its original code and documents its adapted map, artwork and underlying music composition separately; the optional Bobby Prince cover is arranged for NES by Dr C Beatz. See [THIRD_PARTY_ROMS.md](THIRD_PARTY_ROMS.md) for attribution, scope and checksums.

For any other games, use public-domain, homebrew, or otherwise legally licensed ROM files.

Local test ROMs are ignored by git through `.gitignore`.

To provide additional hosted ROMs, place licensed ROM files in `public/roms/` and list them in `public/roms/manifest.json`:

```json
[
  {
    "id": "example",
    "title": "Example Homebrew",
    "url": "/roms/example.nes",
    "author": "Example Author",
    "license": "Example License",
    "source": "https://example.com"
  }
]
```

Each entry needs a unique `id`, which enables `?game=example`. The URL resolves only an ID from this manifest, never an arbitrary ROM URL. The landing prompt waits for a player gesture before starting; normal file loading and the hosted picker remain available for unrecognized IDs.

ROM files are ignored by default. Add narrow `.gitignore` exceptions only for ROMs that you intentionally want to commit and are confident you can redistribute.

## JSNES Fork

8-Bit Pocket currently pins JSNES to `taiyuuki/jsnes` commit `5b27c4243f1cb2528c54941e13c29c4ced7d5a45`, which includes sprite rendering fixes from [bfirsh/jsnes#666](https://github.com/bfirsh/jsnes/pull/666). The fork is pinned to a specific commit so emulator behavior does not change unexpectedly when new commits land on the fork.

The application applies an MMC1 PRG banking correction from `src/mmc1-prg.js`
after loading local or hosted cartridges. It corrects 32 KiB bank selection,
immediate control-mode remapping, and serial-register resets for standard
MMC1 boards with up to 256 KiB PRG ROM. This supports the two-mission
Cyber-Furry Hunter 3D prototype. The correction also follows mapper recreation
during reset and save-state restoration. Extended MMC1 boards above 256 KiB
continue through the pinned core's existing implementation.

The MMC5 correction in `src/mmc5-chr.js` handles NES 2.0 cartridges that
declare more than 8 KiB and up to 1 MiB of volatile CHR RAM with no CHR ROM
or CHR NVRAM. It keeps banked pattern writes, sprite tiles and extended
background attributes in sync, including when the selected bank changes.
Other MMC5 functions, including IRQ timing and expansion audio, still use
the pinned core.

Vite bundles both corrections from application source. Reinstalling JSNES
leaves them in place.

The frame scheduler in `src/frame-pacing.js` normally runs one or two NES
ticks per browser animation callback and draws the newest frame. It carries
up to two outstanding ticks across uneven refreshes. After a missed refresh
it can run a third tick if one is due and the first two took under half a
frame. It drops longer backlogs and resets on pause or visibility changes.
At sustained 30 Hz it matches both emulation and audio to 60 ticks per second.

On secure pages `src/audio-buffer.js` sends mono samples to the pinned
JSNES AudioWorklet once per NES tick. Playback starts with about four
ticks of actual sound, or five when updates arrive in pairs, at typical
44.1 and 48 kHz output rates. This adds a small delay to sound effects.
A long stall can still interrupt sound. The next playback starts with a
fresh buffer. Audio requests never drive emulation or inject silence.
Resuming a paused game checks the new audio context's sample rate.

## Known Limitations

8-Bit Pocket uses JSNES directly rather than a heavier accuracy-focused emulator core. Many games run well, especially with the pinned JSNES fork noted above, but some ROMs may still show minor rendering artifacts or other compatibility issues. The goal of this project is a lightweight, mobile-friendly static web emulator for casual play, not cycle-perfect NES emulation.

iOS Safari audio can be picky about user gestures and device audio settings. The app includes an `AudioContext` compatibility fallback and resumes suspended audio on controller input, but some device/browser combinations may still require checking silent mode, volume, or page reload state.

## Development

```sh
npm install
npm run dev
```

Open the local URL shown by Vite, then use **Open ROM** to load a `.nes` file from your device.

For Wi-Fi testing on a phone, run `npm run build` and `npm run preview`
and open the network address on the same Wi-Fi. On plain HTTP pages where
Web Audio is available but AudioWorklet is missing, the app schedules short
mono buffers for sound effects. Use localhost or a trusted HTTPS origin
to exercise AudioWorklet playback. A plain HTTP phone preview may use
the fallback and miss problems specific to the production audio path.

## Verification

```sh
npm test
```

This checks game-link resolution and asynchronous loading, then runs the bundled Hangar ROM through the pinned JSNES core with the application's MMC1 correction in Node. It checks cartridge identity, logo/credits navigation, both music choices, pause/resume, three encounters, pickups, door, exit and restart with controller input. Generated MMC1 cartridges cover every PRG register value in all four modes, control changes, serial resets, save-state restoration and real local/hosted application loading. Generated MMC5 cartridges exercise CHR banking, aliased writes, ExRAM palettes, sprite selection, reset, save states and both loading paths. Timing tests cover uneven 30, 60 and 120 Hz displays at both 44.1 and 48 kHz, bounded recovery after stalls, audio interruptions, game changes and the Wi-Fi audio fallback. Touch controls and real-device performance receive separate manual checks. The Hangar source and ca65/Python build live in [nes-hangar](https://github.com/DrCBeatz/nes-hangar); this app serves a versioned copy of that release.

## Build

```sh
npm run build
```

The static site is generated in `dist/`.

## Manual S3 Deploy

```sh
aws s3 sync dist s3://nes-emulator-mobile-web-app --delete --exclude ".DS_Store" --exclude "*/.DS_Store"
```

The normal deployment path is GitHub Actions on pushes to `main`.

## HTTPS Domain Infrastructure

The `infrastructure/cloudformation.yml` template creates:

- ACM certificate for `8bitpocket.app` and `www.8bitpocket.app`
- CloudFront distribution with HTTPS redirects
- Route 53 `A` and `AAAA` alias records
- S3 bucket policy that allows CloudFront Origin Access Control to read site files
- GitHub Actions OIDC role for deployment

Deploy the stack in `us-east-1`, which is required for CloudFront ACM certificates:

```sh
aws cloudformation deploy \
  --region us-east-1 \
  --stack-name eightbit-pocket-web \
  --template-file infrastructure/cloudformation.yml \
  --capabilities CAPABILITY_IAM
```

After the stack is created, add these GitHub repository variables:

- `AWS_ROLE_ARN`: stack output `GitHubActionsRoleArn`
- `CLOUDFRONT_DISTRIBUTION_ID`: stack output `CloudFrontDistributionId`

The deploy workflow builds the app, syncs `dist/` to S3, and invalidates CloudFront on pushes to `main`.

## Public S3 Website Fallback

If serving directly from an S3 website endpoint without CloudFront, the bucket needs public object read access:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PublicReadForStaticWebsite",
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::nes-emulator-mobile-web-app/*"
    }
  ]
}
```

## License

MIT

Third-party ROM content is licensed separately. See `THIRD_PARTY_ROMS.md`.
