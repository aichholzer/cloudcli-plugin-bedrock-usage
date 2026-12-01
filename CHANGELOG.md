# Changelog

## 0.2.0, 2026-12-02

### Added

- A "Billed by AWS" card that reads the Bedrock usage charge from Cost Explorer and shows it beside the estimate,
  per model and per UTC day. A read happens when its button is pressed and costs US$0.01. It uses the AWS profile
  named in the Claude Code settings and needs the IAM action `ce:GetCostAndUsage`.
- The MIT licence.

## 0.1.0, 2026-12-01

### Added

- A CloudCLI tab showing Claude Code token use and estimated cost on Amazon Bedrock for the last 7, 30, or 90
  days: totals, cost per day as a chart or a table, and a breakdown by model and by project.
- Token counts read from the Claude Code transcripts, subagents included, with each response counted once.
- Prices read from the public AWS price list for the region in the Claude Code settings, at the regional or the
  global rate the configured inference profile calls for. The tab lists the rates applied.
- An on-disk index of the transcripts. A refresh reads only new and changed files.
