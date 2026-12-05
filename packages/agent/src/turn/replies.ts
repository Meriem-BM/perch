// Fixed replies for outcomes the model does not word itself.

export const REPLIES = {
  inputEmpty: "Send me what you'd like to do, for example: sell 0.25 LINK if it reaches 16 USDC.",
  inputTooLong: "Please send a shorter message with your order details or question.",
  secretShared:
    "Never share a private key or recovery phrase, with Perch or anyone. Perch never needs one: your wallet's key is held by Turnkey. I did not store that message. If it controls real funds, move them to a new wallet now.",
  planCard: "Here is the plan. Tap Approve to place it.",
  closeCard: "Review the card and tap Close order to confirm.",
  swapCard: "Here is the swap. Tap Approve to run it.",
  stopCard: "Here is the stop-loss. Tap Approve to arm it.",
  unbackedNumbers: "I can't back every number in my answer with data I just read. Could you ask again?",
  withheld: "I couldn't send that reply. Could you ask again?",
  unavailable: "I couldn't finish that request. Please try again in a moment.",
  noCard: "I couldn't prepare that card. Please send the request again, with the amount and price.",
  unclear: "I couldn't finish that. Could you say it more simply?",
} as const;
