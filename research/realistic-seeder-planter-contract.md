# Realistic Seeder: planter hardware readings for G5Link

G5Link 2026-11-30 reads an optional `planter` table from `realisticSeederAPI.getSnapshot(vehicle)` and an optional
`realisticSeederAPI.setFastStart(vehicle, on)`. Everything here is optional: leave a part out and the display shows
that module as "Not reported" instead of a fake value. Units are SI in the API; the display converts (lb, inH2O).

```lua
snapshot.planter = {
    -- Gauge wheels (Deere: Gauge Wheels tile, Gauge Wheels detail). Margin = load left on the gauge wheels after
    -- downforce holds the row unit at depth. Contact = share of recent time the wheels touched the ground.
    gaugeWheels = {
        contactPercent = 98.5,   -- 0..100
        marginKg = 45,           -- current margin
        targetMarginKg = 50,     -- what active downforce aims for (nil if downforce is fixed)
        loadKg = 120,            -- optional: total gauge-wheel load
        mode = "auto",           -- optional: "auto" | "manual" | "fixed"
    },
    -- Row cleaners: up to 3 stages (Deere shows 3 value/target pairs). value and target in `unit`.
    rowCleaners = {
        unit = "percent",        -- "percent" (of travel or pressure) or "kPa"
        stages = { {value = 40, target = 40}, {value = 55, target = 50}, {value = 30, target = 30} },
    },
    -- Closing wheels: up to 2 stages (Deere shows 2), same shape as rowCleaners.
    closingWheels = {
        unit = "percent",
        stages = { {value = 60, target = 60}, {value = 35, target = 40} },
    },
    -- Vacuum: one reading per fan or meter section, in kPa (G5 shows inH2O: 1 kPa = 4.015 inH2O).
    vacuum = { targetKPa = 3.7, readingsKPa = {3.68, 3.74} },
    -- Fast Start: meters primed so seed drops from the first metre after a stop.
    fastStart = { available = true, active = false },
    -- Seed spacing CV (planters): 0..1, Deere's "Seed Spacing" tile. Drills keep distributionCvPercent.
    seedSpacingCv = 0.21,
}
```

Stage tables may also carry `name = "Front"`; the display uses it as the stage label.

## Fast Start from the display

```lua
-- server side; returns ok, text (shown to the driver when ok is false)
realisticSeederAPI.setFastStart(vehicle, on)
```

G5Link sends it from the Fast Start module and the Fast Start key, and reports the answer like `applySettings`.
Without the function the display says Fast Start is not available in this version.

## Where G5Link shows them

| Reading | Module | Run page |
|---|---|---|
| Gauge wheels | SeedStar tile, Gauge Wheels | Planter Overview, Planter Details |
| Row cleaners, closing wheels | SeedStar tiles (stages, value over target) | Planter Overview, Summary, Details |
| Seed spacing CV | SeedStar Seed Spacing tile | all SeedStar modules |
| Vacuum | Vacuum | Planter Summary |
| Fast Start | Fast Start (with On/Off) | Planter Overview |
