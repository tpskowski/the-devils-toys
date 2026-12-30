# Optional system capabilities

These format-2 declarations belong in `system.json`. Existing systems can omit them. The installer validates field references. No executable templates, CSS or external URLs are accepted.

## Class reservations

```json
{
  "classReservation": { "field": "job", "label": "Profession", "exclusive": true }
}
```

Use a text field with options. For a free-text field supply a `values` array of public strings to reserve. Only the listed values count. The label appears in conflict messages. A choice on an admitted draft or completed character occupies it in the room, including active visitors. Switching, discarding or deleting releases the previous choice. Set `exclusive` to false to allow duplicates. Omission preserves the old `packetGuide.exclusive` behavior.

On update, the installer checks the incoming reservation rules against each room before committing. If two characters or drafts claim the same exclusive option, the update stops and the previous system stays installed. Change one selection in the named room and retry. Two linked sheets sharing the reserved field count as one selection.

## Portraits, names and appearance

```json
{
  "portraits": {
    "field": "job",
    "title": "Portraits",
    "gallery": [1, 2],
    "portraitPrefix": "fleet-",
    "profiles": [
      { "name": "Pilot", "portrait": 3 },
      { "name": "Echo", "mirror": true }
    ],
    "mirrorLabel": "Mirror a portrait",
    "appearance": "theme"
  },
  "nameGenerator": {
    "templates": ["{alias}", "{title} {alias} of {place}"],
    "pools": [
      { "id": "title", "values": ["Captain", "Navigator"] },
      { "id": "alias", "values": ["Ash", "Finch", "Sky"] },
      { "id": "alias", "when": { "field": "job", "equals": "Echo" }, "values": ["Whisper", "Reverb"] },
      { "id": "place", "values": ["Northport", "the Nine Isles"] }
    ]
  }
}
```

Both work without a creation guide. Portrait profiles map stored field values to local numbered images or mirrored copies. Use `client/src/assets/local-portraits/<systemId>/NN-Name.webp` and keep the upload prefix stable. Gallery IDs are separate from defaults. A guide using these profiles must select the same field.

The generator chooses a template and samples each token independently. Matching pools take precedence over unconditional pools. When neither matches, all variants are eligible. Unknown tokens, missing condition fields and templates that could exceed 80 characters are rejected.

Set `characterCreation.packetGuide.presentation.appearance` and `portraits.appearance` to `theme` for the active palette or `floral` for the decorated style. Old guides with embedded gallery settings retain their floral styling.

## Dice results

```json
{
  "dice": {
    "sheetRolls": [{ "id": "risk", "label": "Take a risk", "expression": "1d20+2" }],
    "results": [
      {
        "id": "critical",
        "source": "natural",
        "sides": 20,
        "count": 1,
        "equals": 20,
        "modes": ["free", "sheet", "save"],
        "priority": 10,
        "label": "Critical!",
        "style": "crit",
        "passed": true
      },
      {
        "id": "match",
        "source": "natural",
        "sides": 6,
        "equalsField": "number",
        "modes": ["sheet", "free", "separate"],
        "label": "Match!",
        "style": "crit",
        "passed": true
      }
    ],
    "skillCheck": {
      "dice": "2d6",
      "label": "Test",
      "success": "equal-or-over",
      "defaultDifficulty": 7,
      "modifierLimits": { "min": -2, "max": 3 },
      "results": [
        { "id": "low", "source": "total", "max": 6, "label": "Setback", "style": "failure" },
        { "id": "middle", "source": "total", "min": 7, "max": 9, "label": "Complication" },
        { "id": "high", "source": "total", "min": 10, "label": "Success", "style": "success" }
      ]
    }
  }
}
```

- The first matching rule at the highest priority wins. Priority defaults to zero. Explicit `dice.results` rules take precedence over preset bands. Bounds are inclusive. A natural match examines kept faces before modifiers. Separate values never match a total.
- `free` covers ordinary tray rolls and chat commands. Other modes are `sheet`, `skill`, `save` and `separate`. Specify die sides and optionally count. A save uses the single kept face. A save rule without `passed` keeps the normal success decision.
- `equalsField` compares with the authorized source character or the roller's active finished character. It skips missing or nonnumeric values. Each sheet button uses the expression declared by the system, verified on the server.
- Preset results cover every integer total, including modifiers. Use an unrestricted total as a final fallback or cover the whole range with adjacent bands. Ordinary sums of the same dice inherit those outcomes. Existing `skillCheck.tiers` declarations continue to work. Specialized combat, matching pools and custom dice retain their own resolution.
