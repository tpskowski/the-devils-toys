# Notices

This repository contains application code and no rules text at all.

| Material                                                                                         | Licence                             |
| ------------------------------------------------------------------------------------------------ | ----------------------------------- |
| Application code and the project's own documentation (excluding third-party assets listed below) | MIT — see [LICENSE](LICENSE)        |
| `client/src/assets/dice-roll.mp3`                                                                | Pixabay Content License — see below |
| `fixtures/toybox` and `fixtures/plainbox`                                                        | CC0 1.0 Universal                   |
| `quotes.md`                                                                                      | Quoted with attribution — see below |

The application is not an adaptation of any rules text. A game system is
installed into a running server and carries its own licence; nothing in this
repository reproduces or adapts one.

## Dice sound effect

The 3D dice roller uses **Dice** by **u_qpfzpydtro**, supplied by the project
maintainer as `u_qpfzpydtro-dice-142528.mp3` and renamed without modifying its audio.

- Source: [Dice on Pixabay](https://pixabay.com/sound-effects/film-special-effects-dice-142528/), asset 142528, published March 15, 2023.
- Licence: [Pixabay Content License summary](https://pixabay.com/service/license-summary/); the binding terms are in [Pixabay's Terms of Service, section 5](https://pixabay.com/service/terms/).
- Source and licence checked September 30, 2026.
- SHA-256: `6a3d37146a9e0a116dc2c8a6663fe9a35c91642d2775eab239ceecdf065688e1`.

This recording retains its separate licence and is excluded from the project's
MIT licence. Pixabay permits commercial and non-commercial use and adaptation,
subject to its restrictions. Attribution is optional; we credit the contributor
here and in the application's Credits. The sound is incorporated into the
tabletop's dice animation, not offered as a stock-audio download. Do not sell or
redistribute it on its own, claim ownership, or imply the contributor's endorsement.
The full terms govern any reuse.

## The test fixtures

`fixtures/toybox` and `fixtures/plainbox` are game systems written for this
repository's own test suite. They reprint no book and are dedicated to the public
domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). They
exist so that the application can be tested without depending on anyone's rules.

## The landing page's quotes

`quotes.md` is a list of short quotations — a line or two each — from novels,
films, and games, every one attributed to who said it, shown one at a time as an
epigraph on the landing page. They are quoted, not licensed: no claim is made
over any of them, and they are not covered by the MIT licence over the rest of
this repository. A server that would rather open with something else replaces the
file.

## Systems that used to be here

Cairn, Monolith, and Cities Without Number were maintained inside this repository
until the game systems were split out. Their text, the record of every change made
to it, and their licences moved with them:

- **Cairn** by Yochai Gal — CC BY-SA 4.0 — `devils-toys-cairn`
- **Monolith: Interstellar Science-Fiction Adventure** by Adam Hensley — CC BY-SA 4.0 — `devils-toys-monolith`
- **Cities Without Number** by Kevin Crawford — CC0 1.0 Universal — `devils-toys-cwn`

None of those authors endorses this project or has reviewed it.

## Not redistributed here

- **No rules text.** No rulebook, no extracted tables, no gear catalogue derived from anyone's book. What a server serves is what its operator installed, and that operator is responsible for having the right to.
- **No original PDFs.** They never were published here, and the repositories that carry the converted text do not publish them either.
- Inter, DM Mono, Unbounded, and Bricolage Grotesque are installed from Fontsource under the [SIL Open Font License 1.1](https://openfontlicense.org/). The Chinese Cigarettes atlas uses Bricolage Grotesque numeral outlines, with the licence included beside the source textures.
- Third-party JavaScript dependencies keep their own licences, available in `node_modules` after `npm install`.
- Anything a table uploads at runtime — audio, images, Markdown references — stays in the server's data directory, which is ignored by Git. Nothing a group adds to a room is part of this repository.
