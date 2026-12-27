# What has been tested

Updated for 1.2.2. "Tested" means a repeatable check exists. Anything else is unverified, even if it looks like it should work.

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
| CSV with a header | Timestamps in seconds, quoted commas, blank cells, invalid timestamps and stray text rows |
| CSV with `altitude_ft`, `velocity_fps`, `temp_f`, `pressure_hpa` | Conversion to metric units. Speed can also be labeled `ft/s`, `ft/sec` or `feet per second`. |
| NDJSON | Valid lines, bad checksums, cut-off lines, and `null` or empty values |
| key=value | Aliases, feet to meters and missing values |

A missing sample stays missing. The app does not guess a peak that was not recorded.

## Known import problems

Units such as mph, km/h, km and g in a CSV header are not converted. The numbers are read as if they were already in the app's own units. Convert those columns before importing, and check a value you know after every import.
