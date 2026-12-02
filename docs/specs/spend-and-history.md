# Spec: what Jarvis spent, and what happened in past conversations

Status: implemented in the sidecar and the Settings panel (see "What has not been verified").

## Why

Two things were missing. Jarvis counted tokens but not money, and nothing for its voice, so neither you nor it could
say what a day cost or which service the money went to. And although every conversation was already saved to
`~/Jarvis/Data/sessions`, there was no way to look at one: once a drawing left the screen it was gone.

## Part 1: spend

### Behaviour

- Every request, spoken reply and call adds one line to `~/Jarvis/Data/usage.jsonl`: counts only, never what was said.
  - A request: model, provider, whether it ran on a subscription (`plan`), the conversation id, tokens in, out, read
    from cache and written to cache.
  - A spoken reply (`kind: "tts"`): the voice provider, its model and the characters spoken.
  - A call (`kind: "stt"`): the engine (Deepgram hands-free or Gemini Live), its model and the seconds it was open.
- Settings > History > Spend shows today, the last 7 days and the last 30 days: a total and one row per service and
  model with its requests, tokens, characters or minutes, and its cost.
- A request made on a subscription (Sign in with Claude) costs nothing extra. Its row says "plan" and shows what the
  same tokens would have cost at API prices, kept apart from the total.
- A model or service with no known price shows its counts and "no price set". Nothing is guessed.
- Jarvis can answer "how much have I spent?" itself with the `spend_report` tool.

### Prices

`sidecar/spend.mjs` ships the prices checked on 2026-12-02:

| What | Price | Source |
|---|---|---|
| Claude models (API) | per million tokens in / out, cache reads, cache writes at 1.25x input | Anthropic's price list |
| Deepgram Aura-2 (voice) | $0.030 per 1,000 characters | deepgram.com/pricing |
| Deepgram Flux (hands-free), English | $0.0065 a minute | deepgram.com/pricing |
| Deepgram Flux, multilingual | $0.0078 a minute | deepgram.com/pricing |

Prices change. `~/Jarvis/Data/rates.json` overrides or adds any of them, in the same shape as `DEFAULT_RATES`:

```json
{ "llm": { "gemini-3.8-flash": { "in": 0.3, "out": 2.5 } }, "tts": { "fish": { "per1kChars": 0.015 } } }
```

Figures are estimates from counts and list prices. The provider's own bill is the truth: free credit, discounts and
taxes are not known here.

### Acceptance

1. A request priced from the table: tokens x price, cache reads and writes at their own prices.
2. A plan request adds 0 to the total and its API value to `planValue`.
3. An unknown model adds to `unpriced`, not to the total.
4. Voice: characters / 1000 x price; a call: seconds / 60 x price.
5. `rates.json` overrides one price without losing the others; a broken file is ignored.
6. Periods: today is since local midnight; 7 and 30 days are rolling.
7. Old lines (no `kind`, no `provider`) still count as requests.

## Part 2: history

### Behaviour

- Settings > History > Conversations lists the saved conversations, newest first: when, the first thing you asked,
  how many questions, what was done (tool uses), how many drawings, and what it cost.
- Opening one shows it in order: what you asked, what Jarvis said, what it did ("Read report.pdf", "Searched the
  web"), and each drawing by its cards' titles.
- **Show again** on a drawing puts its cards back on screen. Marks that pointed at things in a window (rings,
  arrows, underlines) are not redrawn: the window has changed since.
- **Continue** makes that conversation the current one, so the next thing you ask carries on from it.
- Jarvis can look things up itself with the `past_conversations` tool (list, search by words, read one).
- The newest 60 conversations are kept, as before. Screenshots are never saved; drawings are, as the instructions
  Jarvis gave, which is what makes Show again possible.

### Acceptance

1. A user message's date stamp and the app's bracketed notes are not shown as part of the question.
2. A conversation's title is its first real question, shortened.
3. The timeline has asked / said / did / drew entries in order; a failed tool says it failed.
4. `cardsOnly` keeps card marks, drops screen marks and actions, waits and ties, and returns null when no card is left.
5. Search finds conversations by words in questions and replies, newest first.
6. An id that is not a session file name is refused (no reading outside the sessions folder).

## Out of scope

- Reading a provider's real bill or remaining credit.
- Prices for providers not in the table (Gemini, OpenAI, Fish Audio and others): add them in `rates.json`.
- Replaying screen marks, or the voice of an old reply.
- Background agents' own token use (they report tokens to the agents list, not to `usage.jsonl`).

## What has not been verified

Built and tested against files and fake data. Not run inside the desktop app: Show again and Continue have not been
tried on a real screen, and call minutes are measured by the app's clock, not Deepgram's.
