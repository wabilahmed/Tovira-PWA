/** [P100] Rep-facing lines for Connect WhatsApp, in the coach voice. Messages, never currency. */
const n = (x: number): string => x.toLocaleString('en-US');
export const COPY = {
  historyLine: (clients: number, messages: number, left: number): string =>
    `${clients === 1 ? 'This client has' : `These ${n(clients)} clients have`} about ${n(messages)} ${messages === 1 ? 'message' : 'messages'}. You have ${n(left)} left.`,
  notEnough: 'That is more than you have left. Choose fewer clients, or add messages.',
  alreadyConnected: 'WhatsApp is already connected.',
  numberTaken: 'This WhatsApp number is connected to another Tovira account. Disconnect it there first.',
  notBusinessApp: 'That number is not on the WhatsApp Business app. If you use normal WhatsApp, export the chat and send it to Tovira instead.',
  linkExpired: 'This link has expired. Go back to Tovira and tap Connect WhatsApp again.',
  metaFailed: 'WhatsApp did not finish connecting. Nothing was changed. Try again in a minute.',
  cancelled: 'You closed the window before the end. Nothing was changed. Start again when you are ready.',
  notConnected: 'WhatsApp is not connected.',
  pickFirst: 'Choose at least one client.',
  confirmFirst: 'Tick "I understand" first, so you know what connecting changes in your WhatsApp.',
  cannotFollow: 'Tovira cannot follow that person. Their data was removed or is under review.',
  remindTitle: (hours: number): string => `Pick your clients: about ${hours} ${hours === 1 ? 'hour' : 'hours'} left`,
  remindBody: 'WhatsApp is connected. Pick who Tovira follows now and their past chats come in too. After that, new clients start from the day you add them.',
} as const;
