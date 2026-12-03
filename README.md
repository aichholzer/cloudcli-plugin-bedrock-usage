# cloudcli-plugin-bedrock-usage

A [CloudCLI](https://github.com/siteboon/claudecodeui) tab for Claude Code and Codex on Amazon Bedrock: tokens and
estimated cost per day, per model, per project, and per tool, priced from the AWS price list.

The estimate needs no AWS credentials, no claude.ai login, and no ChatGPT login. Comparing it with the bill is
optional and needs one IAM permission.

## Install

In CloudCLI, open **Settings > Plugins**, paste this repository's URL, and select **Install**:

```
https://github.com/aichholzer/cloudcli-plugin-bedrock-usage
```

By hand:

```bash
git clone https://github.com/aichholzer/cloudcli-plugin-bedrock-usage ~/.claude-code-ui/plugins/cloudcli-plugin-bedrock-usage
```

The plugin has no dependencies and no build step. The plugin folder has to be a real folder: CloudCLI skips a
symlink.

## How the cost is worked out

### Tokens

Tokens come from the session files each tool keeps.

**Claude Code**, under `~/.claude/projects`, subagent transcripts included:

- Claude Code writes one line per content block of a response, and every line repeats the response's `usage`
  block. Each response is counted once, by its message id, across all transcripts.
- Cache writes are split into five-minute and one-hour writes, as the transcript records them.

**Codex**, under `~/.codex/sessions`, subagent threads included:

- A `token_usage_record` line holds one response and its response id, and each response is counted once. A
  rollout from a Codex that wrote no such lines is read from its `token_count` events.
- Codex reports the whole prompt as input. The plugin splits it into uncached input, cache reads, and cache
  writes.
- A session counts when its model provider is Amazon Bedrock: the built-in `amazon-bedrock` and
  `amazon-bedrock-runtime`, or a provider in `~/.codex/config.toml` whose `base_url` is a Bedrock endpoint. A
  session on any other provider is left out, and the tab says how many were.

### Prices

Prices come from the file AWS publishes for a region, with no authentication:

```
https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrockFoundationModels/current/<region>/index.json
```

- **Region.** For Claude Code it is `AWS_REGION` in the `env` block of `~/.claude/settings.json`. For Codex it is
  `region` under `[model_providers.<id>.aws]` in `~/.codex/config.toml`, then `AWS_REGION` in `~/.codex/.env`. A
  provider defined by a `base_url` takes the region its endpoint names. Either tool falls back to `us-east-1`.
  Each region has its own price file.
- **Global or regional.** The file lists two rates per model. An inference profile that starts with `global.`
  is priced at the global rate, and every other id at the regional rate. A Codex rollout records the model id it
  sent. A Claude Code transcript records the model and no profile, and the model variables in the settings'
  `env` block decide.
- **Long context.** A model with long-context rates is priced at them for a prompt above 200,000 tokens for a
  Claude model and 272,000 for an OpenAI model. The price file names these rates and gives no threshold. The two
  numbers are the ones Anthropic and OpenAI publish for their own services.
- **Cache writes.** A cache write is priced by how long it is kept: five minutes or one hour for a Claude model,
  thirty minutes for an OpenAI model.
- The file is read once a day and kept in `~/.cache/cloudcli-plugin-bedrock-usage/`. When AWS cannot be reached,
  the last copy is used and the tab says so.

The tab lists the rates it applied, with the region and the date AWS gives for each.

## Comparing with the bill

The **Billed by AWS** card reads Cost Explorer and puts the usage charge beside the estimate, per model and per
day.

- A read happens when the button is pressed, and at no other time. AWS charges US$0.01 per Cost Explorer request.
  A read is two requests, more when Cost Explorer pages its answer: one for the names of the account's Bedrock
  services, one for what each of their usage types cost per day.
- A billed usage type names its model, as in `USE1-anthropic.claude-fable-5-2-mantle-output-tokens-standard`. The
  card adds the usage types up per model, for Anthropic and OpenAI models. Charges for other models and features
  share the row "Other Bedrock use", along with any model that has no session here and under a dollar billed.
- The read uses the profile named by `AWS_PROFILE` in the `env` block of `~/.claude/settings.json`, or `default`,
  with its keys from `~/.aws/credentials`. Static keys are the only kind supported. An SSO, role, or
  `credential_process` profile has none in that file.
- That identity needs one IAM action:

```json
{
  "Version": "2012-10-17",
  "Statement": [{ "Effect": "Allow", "Action": "ce:GetCostAndUsage", "Resource": "*" }]
}
```

- One read covers the last 92 days and is kept in `~/.cache/cloudcli-plugin-bedrock-usage/bill.json`. The tab
  shows that copy until the button is pressed again.

What the two columns hold:

- The bill is the usage charge for every use of Bedrock on the account, with credits, refunds, and tax left out.
  The estimate is Claude Code and Codex on this machine.
- A bill above the estimate is use the session files here do not hold: another machine, another tool, or a
  deleted session.
- Cost Explorer works in UTC days and can run a day behind. The card compares the same UTC days on both sides,
  ending on the last day the bill holds a charge for.

### Checked against a bill

One account's bill for September to November 2026, read on 2026-12-02, for Claude Code:

- The billed rate of every Claude usage type in `us-east-1` equalled the rate in the price file, in each of the
  three months: 87 pairs of usage type and month.
- A `us.` inference profile was billed at the regional rate.
- Over six days with no other use of the account, the transcripts held 96% to 99.9% of the billed cache-read,
  cache-write, and output tokens of each model.
- Billed uncached input tokens were about a hundred times the count in the transcripts, and under 1% of the cost.
  Claude Code makes requests that reach no transcript.

Codex on Bedrock has not been checked against a bill. See "Limits".

## Limits

- The figure is an estimate at on-demand list prices, before credits, discounts, and tax. The AWS bill holds the
  amount charged.
- Every day is priced at the current rates, including days before a price change.
- The region and, for Claude Code, the inference profile come from the settings as they are now. Earlier use
  under other settings is priced with the current ones.
- A response on a service tier other than standard, or of a model the price file lacks, is shown as unpriced. Its
  tokens are counted and its cost is left out.
- Use from another machine is absent unless its session files were copied here. So is every use of Bedrock
  outside Claude Code and Codex.
- Codex support was checked against one two-turn session on Bedrock, Codex CLI 0.173.0 on the `amazon-bedrock`
  provider. Codex fills `cached_input_tokens` and `cache_write_input_tokens` there, both counts sit inside
  `input_tokens`, and the plugin's split equalled the session file. The `amazon-bedrock-runtime` provider and a
  provider with a Bedrock `base_url` were not run. No Codex use has been checked against a bill.

## The session index

The first read of a large history is slow, about ten seconds per gigabyte. The plugin keeps what it read in
`~/.cache/cloudcli-plugin-bedrock-usage/transcripts.json`, keyed by each file's size and modification time, and
reads only new and changed session files after that. Deleting the file forces a full read.

## Development

```bash
npm test
```

| File                 | Holds                                                                  |
| -------------------- | ---------------------------------------------------------------------- |
| `src/transcripts.js` | Reading Claude Code transcripts and keeping the index                  |
| `src/codex.js`       | Reading Codex rollouts                                                 |
| `src/pricing.js`     | The price file, the rate table, and the cost of a response             |
| `src/settings.js`    | Profile, region, and inference profiles from each tool's settings      |
| `src/history.js`     | Totals per day, model, project, and tool                               |
| `src/aws.js`         | Keys from `~/.aws/credentials` and a Signature Version 4 call          |
| `src/billed.js`      | The Cost Explorer read and the comparison with the estimate            |
| `src/server.js`      | The plugin server: `GET /usage?days=30&tz=<IANA zone>`, `POST /billed` |
| `src/index.js`       | The tab. One file with no imports: CloudCLI loads it from a Blob URL   |

## License

Released under the [MIT License](LICENSE).

✌🏼
