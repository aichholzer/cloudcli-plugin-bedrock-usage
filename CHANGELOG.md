# Changelog

## 0.1.0, 2026-12-01

### Added

- A CloudCLI tab showing Claude Code token use and estimated cost on Amazon Bedrock for the last 7, 30, or 90
  days: totals, cost per day as a chart or a table, and a breakdown by model and by project.
- Token counts read from the Claude Code transcripts, subagents included, with each response counted once.
- Prices read from the public AWS price list for the region in the Claude Code settings, at the regional or the
  global rate the configured inference profile calls for. The tab lists the rates applied.
- An on-disk index of the transcripts. A refresh reads only new and changed files.
