# Changelog

## 0.3.0, 2026-12-02

### Added

- Codex on Amazon Bedrock. The tab reads the Codex rollouts under `~/.codex/sessions`, counts each response once,
  and prices OpenAI models from the price file of the region Codex is set to. A session on a provider other than
  Bedrock is left out, and the tab says how many were.
- A "By tool" table, shown when both Claude Code and Codex have use on Bedrock.
- Rows for OpenAI models in the comparison with the bill.

### Changed

- The rates table names the region each model was priced in, and has one cache-write column that says how long
  each rate keeps a write.

## 0.2.1, 2026-12-02

### Fixed

- The "Billed by AWS" card showed the whole bill on one row and no billed amount for any model. Cost Explorer
  reports Claude models under the service "Amazon Bedrock Service", with the model in the usage type. A read now
  asks for the usage types and adds them up per model.
- The comparison included the day before the read, which Cost Explorer had not filled yet. It now ends on the last
  day the bill holds a charge for.

### Changed

- A read of the bill is two Cost Explorer requests, US$0.02, where it was one. The card says how many the last read
  took. A bill kept by 0.2.0 is read again.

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
