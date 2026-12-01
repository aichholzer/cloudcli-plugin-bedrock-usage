# cloudcli-plugin-bedrock-usage

A [CloudCLI](https://github.com/siteboon/claudecodeui) tab for Claude Code on Amazon Bedrock: tokens and estimated
cost per day, per model, and per project, priced from the AWS price list.

It needs no AWS credentials and no claude.ai login.

## Install

In CloudCLI, open **Settings > Plugins**, paste this repository's URL, and select **Install**.

By hand:

```bash
git clone <this repository> ~/.claude-code-ui/plugins/cloudcli-plugin-bedrock-usage
```

The plugin has no dependencies and no build step. The plugin folder has to be a real folder: CloudCLI skips a
symlink.

## How the cost is worked out

**Tokens** come from the Claude Code transcripts under `~/.claude/projects`, subagent transcripts included.

- Claude Code writes one line per content block of a response, and every line repeats the response's `usage`
  block. Each response is counted once, by its message id, across all transcripts.
- Cache writes are split into five-minute and one-hour writes, as the transcript records them.

**Prices** come from the file AWS publishes for the region, with no authentication:

```
https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrockFoundationModels/current/<region>/index.json
```

- The region is `AWS_REGION` in the `env` block of `~/.claude/settings.json`, and `us-east-1` when that is unset.
- The file lists two rates per model: global and regional. A transcript records the model and no inference
  profile. The model variables in the same `env` block decide: a profile id that starts with `global.` is priced
  at the global rate, and every other id at the regional rate.
- A model with long-context rates is priced at them for a prompt above 200,000 tokens.
- The file is read once a day and kept in `~/.cache/cloudcli-plugin-bedrock-usage/`. When AWS cannot be reached,
  the last copy is used and the tab says so.

The tab lists the rates it applied, with the date AWS gives for each.

## Limits

- The figure is an estimate at on-demand list prices, before credits, discounts, and tax. The AWS bill holds the
  amount charged.
- Every day is priced at the current rates, including days before a price change.
- The inference profile comes from the settings as they are now. Earlier use under a different profile is priced
  with the current one.
- A response on a service tier other than standard, or of a model the price file lacks, is shown as unpriced. Its
  tokens are counted and its cost is left out.
- Use from another machine is absent unless its transcripts were copied here.

## The transcript index

The first read of a large history is slow, about ten seconds per gigabyte. The plugin keeps what it read in
`~/.cache/cloudcli-plugin-bedrock-usage/transcripts.json`, keyed by each file's size and modification time, and
reads only new and changed transcripts after that. Deleting the file forces a full read.

## Development

```bash
npm test
```

| File                 | Holds                                                                |
| -------------------- | -------------------------------------------------------------------- |
| `src/transcripts.js` | Reading transcripts and keeping the index                            |
| `src/pricing.js`     | The price file, the rate table, and the cost of a response           |
| `src/settings.js`    | Region and inference profiles from the Claude Code settings          |
| `src/history.js`     | Totals per day, model, and project                                   |
| `src/server.js`      | The plugin server: `GET /usage?days=30&tz=<IANA zone>`               |
| `src/index.js`       | The tab. One file with no imports: CloudCLI loads it from a Blob URL |
