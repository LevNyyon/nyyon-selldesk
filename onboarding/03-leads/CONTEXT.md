# 03 Leads

## Inputs
| What | Where |
|---|---|
| Their lead file, CSV or JSON | Ask for its path, or they upload it on http://localhost:4400/welcome (Add your leads) |
| The desk's id | `nyyon.json` desks, or the import command's error lists them |

## Process
1. `node bin/nyyon.mjs import <desk> <file> --dry` and show them the column mapping and the first lead.
2. If a column is read wrong: `--map "Their Header=phone,Other=skip"`. Fields: name, company, phone, email, city, state,
   category, website, link, skip. Columns that map to nothing stay on the lead under More (URLs as links).
3. The same without `--dry` adds them. Anyone already on the desk with the same phone or email is skipped.

## Outputs
Leads on the desk, in its Due tab.

## Checks
The import prints how many were added. The desk shows them. Then [04-connect](../04-connect/CONTEXT.md).
