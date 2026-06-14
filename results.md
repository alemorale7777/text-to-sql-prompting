# Results — text-to-SQL prompting ladder

> These numbers are produced by a **real** eval run against the Anthropic API.
> They are intentionally blank here so nothing is fabricated. To populate them:
>
> ```bash
> npm run build:db && npm run eval && npm run report
> ```

| Strategy | Accuracy | Valid SQL | $ / run | Median ms |
| --- | --- | --- | --- | --- |
| naive | — | — | — | — |
| schema | — | — | — | — |
| fewshot | — | — | — | — |
| decompose | — | — | — | — |
| selfCorrect | — | — | — | — |
| selfConsistency | — | — | — | — |
| agent | — | — | — | — |

_(run `npm run eval` with `ANTHROPIC_API_KEY` set to populate this table)_
