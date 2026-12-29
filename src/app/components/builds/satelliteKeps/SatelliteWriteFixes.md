# SatelliteWriteFixes

The Write dialog supplies the selected build and egress. This panel subscribes to project changes and loads all saved satellites into [SatelliteChoices](SatelliteChoices.md). Its busy callback keeps the connect action unavailable during saves and orbit updates. The change callback refreshes the parent checks while preserving the selected write parts.
