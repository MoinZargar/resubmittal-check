# Resubmittal Check

Checks whether the corrections a city officer asked for were really made in the new house drawings.

**Try it:** https://resubmittal-check.pages.dev (click "Try sample", no files needed)

![The review screen: the list of corrections on the left, the old and new drawing side by side on the right](docs/review.png)

## The problem

1. Someone sends house drawings to the city.
2. An officer checks them and writes a correction list, for example "Window B must be at least 3'-0" wide."
3. The applicant fixes the drawings and sends them again.
4. The officer searches through both drawings to see if every correction was made. This can happen two or three times.

## What it does

You give it the old drawing, the new drawing and the officer's correction list.

For each correction it answers **Fixed**, **Partly fixed**, **Not fixed** or **Not sure**. It shows the old value, the new value and the place in both drawings. It also lists changes nobody asked for.

The officer accepts or rejects each item and downloads the next correction list. The officer always makes the final decision.

## How it decides

The AI model never decides the answer.

1. The model turns one sentence into a small form. "Window B must be at least 3'-0" wide" becomes: window B, width, at least 36 inches.
2. Code removes any number that is not written in the officer's sentence.
3. Code finds window B in both drawings, reads its width and compares it.
4. If anything is unclear, the answer is Not sure, with the reason.

Wrongly saying "Fixed" is the worst mistake, because a real problem could be missed. So the code prefers Not sure to a guess.

## Scores

Test: 24 reviews made from 12 public house plans (LA County, Sacramento and Santa Ana), with 262 corrections. A script changes the real PDFs, so the right answers are known.

| | First run | After reading more drawing formats |
|---|---|---|
| Correct | 120 (46%) | 254 (97%) |
| Said Fixed when it was not | 0 | 0 |
| Any other wrong answer | 0 | 0 |
| Said Not sure when an answer was possible | 142 | 8 |

Six houses were used while improving the code. The other six were scored only at the end: 124 of 130 (95%).

How to read these numbers:

- "Not sure" is the right answer for 72 of the 262 corrections. Of the 190 that need a real answer, 182 were right.
- We wrote the corrections and made the changes ourselves. They are not real city letters.
- All 12 houses come from the same 3 cities, and we had seen how all of them write their tables. Another city may score lower.

An earlier, smaller test compared this method with a model that reads both PDFs and answers alone. It had 30 corrections on one house, one run each, and the two methods used different Gemini models.

| | Correct | Said Fixed when it was not |
|---|---|---|
| This method | 27 of 30 | 0 |
| Model alone | 27 of 30 | 2 |

All results are in [`samples/scores`](samples/scores).

## What it cannot do yet

- It reads text, not drawn lines. It cannot measure a wall, and it often cannot tell which door is the front door unless the plan says so in words.
- It cannot read scanned drawings.
- It does not know the building code. It checks only what the officer wrote.
- There is no login. Anyone with a review's link can open it. Uploaded files are deleted after 7 days.
- The live site accepts 10 reviews a day, to stay inside the free plan.

## How it is built

```
Browser            reads the PDF text, uploads the PDF and the text
  -> Worker API    saves files in KV and the review in PostgreSQL
  -> prepare queue splits the correction list into single corrections
  -> checks queue  one job per correction: model makes the form, code checks it
  -> PostgreSQL    one result per correction, shown on the review screen
```

- The browser reads the PDF because a free Worker has too little processor time.
- A failed job is tried again. If it keeps failing, it goes to a dead letter queue and the screen says so.
- The same job can arrive twice without making a second result.
- The model's form for a sentence is saved, so the same sentence is not paid for twice.

TypeScript, React, Vite, pdf.js, Hono, Cloudflare Workers, Queues, KV and Hyperdrive, PostgreSQL, Gemini.

| Folder | What is in it |
|---|---|
| `web` | The pages |
| `worker/src/core` | Finding, reading and comparing values |
| `worker/src/routes`, `worker/src/jobs` | API and queue jobs |
| `db/migrations` | Tables |
| `samples` | Sample drawings, right answers, test makers and scores |
| `scripts` | Scoring and checks |
| `pages` | Serves the pages.dev address |

## Run it on your computer

You need Node 22 or newer, Docker and a Gemini API key.

```bash
npm ci
npm run db:up
npm run db:migrate
echo "GEMINI_API_KEY=your-key" > worker/.dev.vars
npm -w web run build
npm run dev:api
```

Open http://localhost:8787. Nothing on your computer touches the live database.

Checks:

```bash
npm test
npm run typecheck
npm run jobs:check   # queue retries, duplicates and limits, with a fake model
```

The 24-review test needs the public plans, which are not in this repository because we do not own them. `samples/make_reviews.py` lists the files it expects.

## About the drawings

The sample drawing is based on a public pre-approved plan from Los Angeles County Public Works. It was changed for testing and is **not for construction**. This project is not connected to or approved by any city or county.
