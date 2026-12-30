# SatelliteInclusion

[SatelliteChoices](SatelliteChoices.md) and the Library manager use this radio group for a spacecraft or transmitter UUID. Pass the build, entity ID, accessible label, effective library default and disabled state. The selected option comes from the build override. The change callback receives `exclude`, `inherit` or `include`. A disabled pair still shows its saved choice while the parent spacecraft is off.
