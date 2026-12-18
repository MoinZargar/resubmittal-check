# Resubmittal Check

Checks whether the corrections a building plan reviewer asked for were really made in the new drawings.

**Status:** planning finished, no code yet.

## The problem

A city officer reviews house drawings and sends back a correction list. The applicant fixes the drawings and sends them again. The officer then has to search through the drawings again to see if each correction was made.

## What Resubmittal Check will do

Input:

- the old drawing (PDF)
- the new drawing (PDF)
- the officer's correction list (pasted text or PDF)

Output for each correction: **Fixed**, **Partly fixed**, **Not fixed** or **Not sure**, with the old value, the new value and the exact place in both drawings.

The officer makes the final decision. If the tool cannot tell, it says "Not sure" and gives the reason.

## Planned stack

TypeScript, Cloudflare Workers, Queues and R2, and PostgreSQL.
