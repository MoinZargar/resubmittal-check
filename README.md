# Resubmittal Check

Checks whether the mistakes a building plan reviewer pointed out were really fixed in the new drawings.

**Status:** planning finished, no code yet.

## The problem

A city officer reviews house drawings and sends back a list of mistakes. The designer fixes them and sends new drawings. The officer then has to search through the drawings again to see if each mistake was fixed.

## What Resubmittal Check will do

Input:

- the old drawing (PDF)
- the new drawing (PDF)
- the officer's list of mistakes (pasted text or PDF)

Output for each mistake: **Fixed**, **Partly fixed**, **Not fixed** or **Not sure**, with the old value, the new value and the exact place in both drawings.

The officer makes the final decision. If the tool cannot tell, it says "Not sure" and gives the reason.

## Planned stack

TypeScript, Cloudflare Workers, Queues and R2, and PostgreSQL.
