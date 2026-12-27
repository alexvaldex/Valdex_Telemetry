# What has been tested

Updated for 1.2.1. "Tested" means a repeatable check exists. Anything else is unverified, even if it looks like it should work.

## Systems

| System | Installer built | App launched and checked |
|---|---|---|
| macOS 26.2, Apple silicon | Yes | Yes, with a debug build and the simulator interface. The release installer is unverified. |
| macOS, Intel | Yes, in the universal build | No |
| Windows, 64-bit | Yes | No |
| Linux, 64-bit (`.deb`, `.rpm`, `.AppImage`) | Yes | No |
| Browser version, Chrome | Not needed | Yes, with the simulator. Serial hardware is unverified. |

The macOS app is not notarized and the Windows installers are not signed, so both systems may show a warning.

## Devices

**No device has been verified.** The app has presets named for some brands. They select a file format. They do not mean that the brand's hardware or exports have been tested.

To verify a device, we need a sanitized sample file, its expected units and a test in `src/__tests__/fixtures.test.ts`.

## File formats

Each row is checked by an automated test that uses a small synthetic file.

| Format | What is checked |
|---|---|
| CSV with a header | Timestamps in seconds, quoted commas, blank cells and invalid timestamps |
| CSV with `altitude_ft`, `velocity_fps`, `temp_f`, `pressure_hpa` | Conversion to metric units |
| NDJSON | Valid lines, bad checksums and cut-off lines |
| key=value | Aliases, feet to meters and missing values |

A missing sample stays missing. The app does not guess a peak that was not recorded.

## Known import problems

These are not fixed yet. Each has a test that will flag when it is.

| Problem | Effect | What to do for now |
|---|---|---|
| `Velocity (ft/s)` in a CSV header is read as m/s | Speed is about 3.3 times too high | Rename the column to `velocity_fps` |
| A text-only row in the middle of a CSV is treated as a new header | Later rows can be dropped without a warning | Remove text rows from a copy of the file |
| An empty string in JSON, such as `"alt":""`, is read as 0 | A missing value looks like a real zero | Leave the field out |
| `null` in a line with `"v":1` can reject the whole line | Other readings on that line are lost | Leave the field out |

Units such as g, mph and km in a CSV header are not converted either. Convert those columns before importing.
