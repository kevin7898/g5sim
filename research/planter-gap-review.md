# Planter: Deere G5 vs G5Link, gaps and a simulator checklist

Compared 2026-11-30: the planting sections and plates of `Deere G5 Display Simulator Complete Field Reference.pdf`
(pages 3-14, plates P001-P039) against G5Link `main` (Planter Overview and Section Control pages, demo 1775NT) and
the Realistic Seeder placement API (`RSPlacementAPI.lua`: `getSnapshot`, `getSectionControl`, `applySettings`,
`getPresets`).

## How the two compare

| Deere (planting set) | G5Link today |
|---|---|
| **5 run pages:** Planter Overview, Planter & Fertilizer Summary, Guidance, Planter Summary, Planter Details (P002, P022-P025) | Seeder set: Guidance, **Planter Overview**, Section Control, Work Monitor, Implement Details, Hydraulics, EPG |
| **SeedStar module** (P024/P025): 3 x 2 tiles (Population with target under it, Gauge Wheels, Row Cleaners, Singulation, Seed Spacing, Closing Wheels), then a **row deviation chart** with high / inspected / low row, a **row status strip** and **Tools** | 8 tiles (Target Rate, Actual Rate, Singulation, Skips/Doubles or CV, Seed Depth, Population est., Yield Potential), **row bars** of absolute rate per row, Seed Monitor & Section Control panel |
| Rates in **ksds/ac** (36.0) with the target under the live value | Full numbers (84016 seeds/ha); target and actual in separate tiles |
| **Target Rates** window (P036): 5 presets + Rx, tap to switch, keypad to edit; the bar key shows the live target (36.0) | No way to set the rate, depth, downforce or closing from the display |
| **Seed & Alarm Setup** (P028-P030): population +/-10 %, singulation low 92 %, spacing CV 0.35; seed tab locked while planting | One fixed alarm: singulation below 92 % |
| **Row override** (P032/P033): arrows under the strip turn rows off, Enable All | Section Control page: 16 lane buttons, On/Off, Minimize Skips |
| **Planter Tools** (P027): Seed & Alarm Setup, Planter Setup, Runoff, Diagnostics | None |
| **ExactRate** liquid fertilizer (P034, P022): tank, sections, pump, mode | None |
| Counters A (one tile) / Counters B (area, distance, time, avg speed) | Work Monitor page |
| Shortcut bar: Setup, Work, Section Ctl, AutoTrac, Guidance, Swap Track, **Target Rate**, Row Runoff, EPG, SeedStar, ExactRate, Fast Start, Menu | Engine, Cruise, Lower/Raise, Turn On, Work, Setup, Rate, Headland, Fold, Work Lights, Display, Menu |

## What FS25 can supply (Realistic Seeder 2.6 placement API)

- **Have now:** target rate (per acre; seeds or lb), actual rate and skips/doubles or CV (seed monitor fitted),
  depth set point (and measured depth with a depth sensor), downforce % and closing %, population target and
  established (model), yield potential, soil moisture/compaction, per-row active/reason, per-row rate with a monitor,
  seed tank (fill type, litres, source vehicle), presets, settings revision.
- **Can set:** `applySettings(vehicle, revision, {ratePerAcre, depthMm, pressurePercent, closingPercent})`.
  G5Link does not use it yet.
- **Not in FS25 or the mod:** gauge-wheel load, row cleaner and closing-wheel stages as separate readings, vacuum,
  meter purge/brush, Fast Start, frame control. Show them only if a mod adds them; otherwise leave them out rather
  than fake them.
- **Fertilizer:** FS25's FertilizingSowingMachine has its own tank. Tank level and on/off are readable through the
  vehicle; a rate is not.

## Gaps worth building, in order

1. **Set the planter from the display** (data exists): Target Rates window with the 5 presets plus the live value,
   and depth / downforce / closing steppers, through `applySettings`. Put the current target on the Rate key.
2. **SeedStar-style module** (data exists): target under the live value, rates in ksds/ac (or k seeds/ha), and a
   row chart of deviation from target with the high, low and an inspected row (tap a row to inspect it).
3. **Planting alarms** (data exists): population +/-10 %, singulation, skips, doubles/CV, seed tank low/empty,
   with editable thresholds in a Seed & Alarm window. Today only singulation alarms.
4. **Row status strip with states:** planting, auto off (overlap/boundary), manually off, no seed / not working.
   The API gives `active` and `reason`; the strip just needs the four looks Deere uses.
5. **Page set closer to Deere's:** Planter Summary (counters + guidance + SeedStar module) and Planter Details
   (full SeedStar + compact map) as factory pages, using Layout Manager.
6. **Fertilizer card** for fertilizing seeders: tank and on/off.
7. **Planting key set:** Section Ctl, Target Rate and SeedStar keys on the planting bar.

## Simulator checklist (to fill the gaps the PDF leaves open)

Start the same planter session (1775NT 24-row, ExactEmerge, ExactRate, StarFire 7500) unless noted.
Capture each screen; note values and what changed.

1. **Alarms firing.** Set Product Alarms tight (population +/-2 %, singulation low 99 %) and plant: capture the
   window shade text and colour, the tile treatment (colour / border) and the row strip for an alarming row.
   Then put the thresholds back.
2. **Section Control on.** Turn Master on with Exterior and Interior boundary on, and plant into the headland and
   over a planted pass: capture the row strip while rows shut off (auto off look vs manual off), the map, and the
   Section Ctl key state.
3. **Row override in detail.** Turn off 2-3 rows with the arrows: capture each step, the Enable All state, and the
   strip colours for manual off. Then Enable All.
4. **Target Rates.** Switch from Rate 1 to Rate 2 while planting, edit a preset with the keypad, and look at the Rx
   row: capture the window, the bar key and the Population tile target changing.
5. **Population chart.** Tap the inspected row (R1) and choose another row; capture the keypad and the chart. Note
   the chart scale (what +/- means in ksds/ac) if a scale or units are shown anywhere.
6. **Seed tank low / empty.** If the simulator can run the hopper down or has a low-seed exercise, capture the alarm.
7. **A drill.** If the launcher offers an air seeder or drill (1890, N542C, 1990CCS), run it: capture its run pages,
   units (lb/ac or bu/ac), distribution/blockage readings and section display. G5Link supports drills but the PDF
   only covers the 24-row planter.
8. **ExactRate on.** Turn the fertilizer mode to Continuous with a product and rate: capture the tank card, sections,
   pump and rate while planting.
9. **Work Totals during planting.** Capture Summary and the crop page after a longer pass (worked, remaining,
   average rate, seeds applied) for comparison with the Ops Center records.
10. **Seed & Alarm Setup, Seed tab, when stopped.** It was locked while planting; capture what it allows when the
    planter is stopped.

Anything the simulator can't show, note it as "not available in the simulator" so it isn't guessed later.
