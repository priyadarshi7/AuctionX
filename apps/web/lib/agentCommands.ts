// The two commands the page recognises by itself, without the language model
// (ADR-0053). Both match only a whole message, so "stop at 300" or "don't
// stop" go to the model instead. No imports, so it can be tested directly.

// Stopping must work when the AI service does not.
const STOP =
  /^(?:(?:please|ok|okay|hey|host)[\s,]+)*(?:stop|cancel|halt|pause|abort)(?:[\s,]+(?:stop|it|that|this|now|please|bidding|bids?|auto|autobid|autobidding|auto-bid|auto-bidding|the|my|for|me|process))*[\s.!]*$/i;

// Strict on purpose: a stray "yes" must never start bidding.
const CONFIRM = /^(?:yes[\s,]+)?confirm(?:ed)?(?:[\s,]+(?:it|that|please))?[\s.!]*$/i;

export const isStopCommand = (message: string) => STOP.test(message.trim());

export const isConfirmCommand = (message: string) => CONFIRM.test(message.trim());
