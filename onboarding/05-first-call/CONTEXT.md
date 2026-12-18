# 05 The first call

## Inputs
| What | Where |
|---|---|
| A lead to call (their own phone is fine) | The desk |
| The recorder window open | 04-connect, Recorder |

## Process
1. With the recorder open, click Zoom call on a lead (or tap the number on a phone) and talk for 20 seconds.
2. Hang up, pick an outcome on the lead.
3. Wait about a minute: the recording uploads and Whisper writes the transcript on this computer.

## Outputs
A call on the lead with its recording and a transcript split by speaker: their first name, and "Them".

## Checks
- The lead shows the call and its transcript. A red bar on the desk means the recorder was off or heard one side only:
  share system audio again.
- Within 5 minutes the CRM's Conversations page shows the call, and its AI reading appears once Claude has read it.
- No transcript: `node bin/nyyon.mjs doctor` (the model may still be downloading) and `data/logs/desk-<id>.log`.

Done. Everyday tasks are in [ops](../../ops/CONTEXT.md).
