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

You give it the old drawing, the new drawing and the correction list.

For each correction it answers **Fixed**, **Partly fixed**, **Not fixed** or **Not sure**. It shows the old value, the new value and the place in both drawings. It also lists changes nobody asked for.

The officer accepts or rejects each item and downloads the next correction list. The officer always makes the final decision.

## Architecture

```mermaid
flowchart LR
    B["<b>Officer's browser</b><br/>1. Old drawing<br/>2. New drawing<br/>3. Correction list<br/>Reads the text of both PDFs"]
    A["<b>API (Worker)</b><br/>1. Save the review in the database<br/>2. Save PDFs and text in KV<br/>3. Send a queue message"]
    KV[("<b>KV storage</b><br/>PDFs and text JSON<br/>kept 7 days")]
    PQ["<b>Prepare queue</b><br/>{ reviewId }"]
    P["<b>Prepare job (Worker)</b><br/>1. Split the list into corrections<br/>2. Save them in the database<br/>3. Send one message for each"]
    CQ["<b>Check queue</b><br/>{ correctionId }"]
    C["<b>Check job (Worker)</b><br/>1. Hash the sentence, look in the cache<br/>2. Not there: Gemini turns it into a form<br/>3. Code finds the value in both drawings<br/>4. Code compares it with the limit<br/>5. Unclear: answer Not sure<br/>6. Save the result"]
    DB[("<b>PostgreSQL</b><br/>reviews, corrections,<br/>results, LLM cache")]
    D1["<b>Prepare DLQ</b><br/>Review marked as failed"]
    D2["<b>Check DLQ</b><br/>Correction shown as<br/>Couldn't check"]

    B -->|upload| A
    A -->|"results, asked for every 2 s"| B
    A --> KV
    A --> DB
    A --> PQ --> P --> CQ --> C
    P --> DB
    KV --> C
    C --> DB
    PQ -.->|"4 tries failed"| D1
    CQ -.->|"4 tries failed"| D2
```

**Why it is built this way**

- **The model never decides the answer.** It only turns a sentence into a small form: window B, width, at least 36 inches. Code removes any number that is not in the officer's sentence, then finds and compares the values.
- **Not sure instead of a guess.** Wrongly saying "Fixed" is the worst mistake, because a real problem could be missed.
- **The browser reads the PDFs.** A free Worker has too little processor time for it.
- **One job for each correction.** If one fails, the others still finish.
- **Jobs are safe to run twice.** A repeated message does not make a second result.
- **The same sentence is paid for once.** Its form is saved under a SHA-256 hash of the sentence, the prompt version and the model name.

## Tech stack

| Part | Used |
|---|---|
| Language | TypeScript |
| Frontend | React, Vite, pdf.js |
| API | Hono on Cloudflare Workers |
| Background jobs | Cloudflare Queues with dead letter queues |
| File storage | Cloudflare KV |
| Database | PostgreSQL, reached through Cloudflare Hyperdrive |
| AI model | Gemini (`gemini-3.5-flash-lite`) |
| Tests | Vitest |
| Test drawings | Python with PyMuPDF |
| Local database | Docker |

## Test result

24 reviews made from 12 public house plans (LA County, Sacramento and Santa Ana), with 262 corrections:

| | |
|---|---|
| Correct | **254 of 262 (97%)** |
| Said Fixed when it was not | **0** |
| Said Not sure when an answer was possible | 8 |

A script changed the real PDFs, so the right answers are known. We wrote the corrections ourselves, and 6 of the 12 houses were also used while improving the code. Cities with other drawing styles may score lower. Every answer is in [`samples/scores/reviews-final.json`](samples/scores/reviews-final.json).

## Install and run

You need Node 22 or newer, Docker, and a [Gemini API key](https://aistudio.google.com/apikey).

Docker runs the PostgreSQL database. The app itself runs with Node, where Cloudflare's `wrangler` copies the queues and KV on your computer. You do not need a Cloudflare account for this.

```bash
# 1. Install
npm ci

# 2. Start PostgreSQL in Docker and make the tables
npm run db:up
npm run db:migrate

# 3. Add your key (see Secrets below)
echo "GEMINI_API_KEY=your-key" > worker/.dev.vars

# 4. Build the pages and start
npm -w web run build
npm run dev:api
```

Open http://localhost:8787.

To stop the database, run `docker compose down`. Add `-v` to delete its data too.

### Checks

```bash
npm test
npm run typecheck
npm run jobs:check   # retries, duplicates and limits, with a fake model
```

## Secrets

Git ignores `.env` and `.dev.vars`. Never commit a key.

| Secret | On your computer | On Cloudflare |
|---|---|---|
| Gemini key | `GEMINI_API_KEY` in `worker/.dev.vars` | In `worker/`: `npx wrangler secret put GEMINI_API_KEY` |
| Gemini key for the scoring scripts | `GEMINI_API_KEY` in `.env` in the main folder | Not used |
| Database address and password | Not needed. The Docker database uses a test login | Inside Hyperdrive: `npx wrangler hyperdrive create <name> --connection-string="<address>"` |

`worker/wrangler.toml` holds only ids and settings. To deploy your own copy, make your own KV namespace, queues and Hyperdrive, and put their ids there.

## Limits

- It reads text, not drawn lines. It cannot measure a wall, and it may not know which door is the front door.
- It cannot read scanned drawings.
- It does not know the building code. It checks only what the officer wrote.
- There is no login. Anyone with a review's link can open it.
- The live site accepts 10 reviews a day, to stay inside the free plan.

## Folders

| Folder | What is in it |
|---|---|
| `web` | The pages |
| `worker/src/core` | Finding, reading and comparing values |
| `worker/src/routes`, `worker/src/jobs` | API and queue jobs |
| `db/migrations` | Tables |
| `samples` | Sample drawings, right answers and scores |
| `scripts` | Scoring and checks |
| `pages` | Serves the pages.dev address |

## About the drawings

The test used free, public, pre-approved plans for small houses, downloaded in December 2026:

| Source | Plans |
|---|---|
| [Los Angeles County Public Works](https://dpw.lacounty.gov/building-and-safety/adu/pre-approved) | [Plan A](https://dpw.lacounty.gov/building-and-safety/docs/ADU_A_1200.pdf), [Plan B](https://dpw.lacounty.gov/building-and-safety/docs/ADU_B_1200.pdf), [Plan C](https://dpw.lacounty.gov/building-and-safety/docs/ADU_C_800.pdf) |
| [City of Sacramento](https://adu.cityofsacramento.org/Shelf-ready-plans) | [Studio](https://adu.cityofsacramento.org/content/dam/cityofsacramento/adu/plan/ADU_STUDIO.pdf), [1 bedroom](https://adu.cityofsacramento.org/content/dam/cityofsacramento/adu/plan/ADU_1_BEDROOM.pdf), [2 bedroom](https://adu.cityofsacramento.org/content/dam/cityofsacramento/adu/plan/ADU_2_BEDROOM.pdf) |
| [City of Santa Ana](https://santa-ana.gov/pre-approved-adu-plans) | [1 bedroom Craftsman](https://santa-ana.gov/documents/pre-approved-adu-plan-jga-1-bedroom-craftsman/), [1 bedroom Spanish](https://santa-ana.gov/documents/pre-approved-adu-plan-jga-1-bedroom-spanish/), [2 bedroom Contemporary](https://santa-ana.gov/documents/the-pre-approval-adu-plans-program-2-bedroom-contemporary/), [1 bedroom Contemporary](https://santa-ana.gov/documents/the-pre-approval-adu-plans-program-1-bedroom-contemporary/), [1 bedroom](https://santa-ana.gov/documents/the-pre-approval-adu-plans-program-1-bedroom/), [Studio](https://santa-ana.gov/documents/the-pre-approval-adu-plans-program-studio/) |

The plans belong to their owners. Only the sample pair in `samples`, made from Los Angeles County's Plan C, is in this repository. It was changed for testing and is **not for construction**. This project is not connected to or approved by any city or county.
