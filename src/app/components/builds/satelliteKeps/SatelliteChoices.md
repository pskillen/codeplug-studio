# SatelliteChoices

The [Library list](../../../routes/library/lists/SatelliteKepsListPage.tsx), [build page](../../../routes/builds/BuildSatelliteKepsPage.tsx) and [inline write fixes](SatelliteWriteFixes.tsx) pass all saved spacecraft in `rows`. An optional `target` supplies a build, connection and callbacks for revision-checked saves. Without a target the library can still edit tracking and defaults.

`kepsWriteChecks` determines whole-build counts, exclusions and packed names before filtering. [satelliteFit](satelliteFit.ts) rechecks the proposed exclusions before offering Apply. Library injects its actions and an optional focused row. The build page keeps its full packed table. Inline mode leaves navigation to the host and signals busy while editing.

See [Satellite choices](../../../../../docs/features/satellite-keps/choices.md).
