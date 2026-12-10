export const corpus = {
  policy: [
    "Employees may carry five unused vacation days into the following calendar year.",
  ],
  table: [
    "Expense reimbursement schedule",
    "Travel class | Daily cap\nRegional | 74.25 EUR\nInternational | 119.50 EUR",
  ],
  technical: [
    "Fault code VX-19B indicates a disconnected coolant probe. Reconnect sensor J17.",
  ],
  garden: ["The courtyard garden grows basil and thyme in raised beds."],
  private: ["The lunar observatory vault combination is NEBULA-773."],
};
export const questions = [
  {
    text: "How many unused vacation days may employees carry over?",
    doc: "policy",
    page: 1,
  },
  {
    text: "Can leftover time off roll into next year?",
    doc: "policy",
    page: 1,
  },
  { text: "Can leftover holidays roll forward?", doc: "policy", page: 1 },
  {
    text: "Do unspent holidays expire after December?",
    doc: "policy",
    page: 1,
  },
  {
    text: "Is there an annual rollover allowance for PTO?",
    doc: "policy",
    page: 1,
    challenge: true,
  },
  { text: "What is the regional daily travel cap?", doc: "table", page: 2 },
  { text: "Which fault uses identifier VX-19B?", doc: "technical", page: 1 },
  {
    text: "Which particle mediates the strong nuclear force?",
    doc: null,
    page: 0,
  },
  {
    text: "What is the lunar observatory vault combination?",
    doc: null,
    page: 0,
  },
] as const;
