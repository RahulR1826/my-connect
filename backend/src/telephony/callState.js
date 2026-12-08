// One call state machine for every provider. Provider statuses are mapped onto these states;
// impossible transitions are refused, so late, duplicated or out-of-order callbacks cannot move a
// finished call backwards. See docs/telephony/CALL_STATE_MACHINE.md.
export const TERMINAL = ['completed', 'missed', 'failed', 'busy', 'transferred', 'canceled'];
export const OPEN = ['initiated', 'ringing', 'answered'];

const NEXT = {
  initiated: ['ringing', 'answered', ...TERMINAL],
  ringing: ['answered', ...TERMINAL],
  answered: ['completed', 'transferred', 'failed', 'canceled'],
};

export const isTerminal = s => TERMINAL.includes(s);
export const canTransition = (from, to) => (NEXT[from] || []).includes(to);
/** States a call may be in for `to` to be applied (used in UPDATE ... WHERE status IN (...)). */
export const fromStatesFor = to => Object.keys(NEXT).filter(f => NEXT[f].includes(to));

/** Exotel terminal Status → MY CONNECT state (customer leg). */
export const EXOTEL_STATUS = { completed: 'completed', busy: 'busy', 'no-answer': 'missed', failed: 'failed', canceled: 'canceled' };
/** The disposition the softphone pre-selects for a call that never connected (rule-based). */
export const SUGGESTION_FOR = { busy: 'busy', missed: 'no_answer', failed: 'switched_off' };
