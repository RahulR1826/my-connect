# Call state machine

One state machine (`backend/src/telephony/callState.js`) serves the simulator and Exotel.

```
initiated ──► ringing ──► answered ──► completed
    │            │            │
    │            ├──► missed  └──► failed
    │            ├──► busy
    │            ├──► failed
    │            └──► canceled
    └──► failed / canceled
```

Terminal: `completed`, `missed`, `busy`, `failed`, `canceled`. Open: `initiated`, `ringing`, `answered`.

## Rules

- **Moves only forward.** Every update is `UPDATE calls ... WHERE id = ? AND status IN (<allowed from-states>)`, so a late or repeated event can never reopen a finished call.
- **Webhooks are de-duplicated** in `provider_events` with a key such as `exotel:{CallSid}:status:{EventType}:{Status}`. A repeat returns `duplicate` and changes nothing.
- **Out-of-order events.** A `terminal` before `answered` closes the call; a later `answered` is ignored.
- **One call per provider id.** A unique index on `(provider, provider_call_id)`.

## Exotel status mapping

| Exotel | MY CONNECT | Disposition suggestion |
|---|---|---|
| completed, talk time > 0 | completed | — |
| completed, talk time 0, customer leg not completed | missed | no_answer |
| busy | busy | busy |
| no-answer | missed | no_answer |
| failed | failed | switched_off |
| canceled | canceled | — |
| employee leg not completed (outbound) | canceled, reason `agent_unanswered` | none owed |

## Agent status

`available → ringing → on_call → wrap_up → available`. An agent is reserved atomically (`UPDATE users SET agent_status='ringing' WHERE id=? AND agent_status='available'`), so two calls can never take the same employee. While a disposition is owed, the employee cannot dial (Rule 8).

## Recovery

- **Reconciliation** every 60 s: an Exotel call open for more than 2 minutes is checked with Call Details and closed with the real result. A call that never got an Exotel id is marked failed.
- **Recordings**: `recording_status` none → pending → saved / failed. Up to 6 attempts, backing off by attempt × 60 s.
- **Server restart**: open simulator calls are closed (their audio is gone). Exotel calls are left alone and reconciled.
