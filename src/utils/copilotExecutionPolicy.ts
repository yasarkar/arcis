// src/utils/copilotExecutionPolicy.ts
// ARC-025: the Copilot prompt used to say "ALWAYS execute explicit user transactional commands …
// NEVER refuse", which reads as "never refuse anything that looks like a command". One owner for
// the sentence, imported by the only prompt builder (api/copilot.ts); the browser keeps no prompt
// of its own, so there is nothing to drift apart.
//
// The policy keeps the useful half — a fully specified command is prepared, never deflected to the
// faucet — and states the boundary: no action for questions, hypotheticals, negations or commands
// missing their parameters, and no implied execution (the user confirms in the action card).

/** Advice names no command, so no tool may answer it. `queryArcisLLM` adds the card, sized by the snapshot. */
/** For a Mainnet message that is no command: the model once announced a transfer card that never opened. */
export const NO_CARD_POLICY =
  'The app did not read the last message as a transaction command, so no transaction card opens for it. Never say that a request was received, that a card is opening or ready, or that a transaction was prepared. If the user seems to want a transaction, ask them to write it as a full command, e.g. "send 5 USDC to 0x...".'

export const STRATEGY_CARD_POLICY =
  'Never call a tool for advice: write the full analysis as text. When the user asked for a strategy, the app itself adds a deposit card for exactly the Recommended Vault Allocation, and the user decides; never say that a transaction was prepared.'

export const COPILOT_EXECUTION_POLICY =
  'Prepare an explicit transactional command that names its amount — and, for a transfer, its recipient — by calling the matching tool ' +
  '(execute_send, execute_swap, execute_deposit_yield, execute_withdraw_yield, execute_add_liquidity, execute_remove_liquidity, execute_claim_fees, execute_bridge), and never answer such a command with a faucet message; ' +
  'the execution engine and session-key limits validate the real-time balance. ' +
  'This never authorises acting on a question, a hypothetical, a negated/cancelled request (e.g. "…yapma", "don\'t send"), ' +
  'or a command missing an amount or recipient — ask for the missing parameter instead. ' +
  'You never sign or broadcast anything yourself: the user confirms in the action card, which is where the risk warnings are shown.'
