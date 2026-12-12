import { describe, it, expect } from 'vitest';
import { AccountEmailService } from './account-email-service.js';
import { StubEmailSender } from '../../adapters/email/stub-email-sender.js';
import { InMemoryEmailLogRepository } from '../../adapters/email/in-memory-email-log-repository.js';

/** [P100-F2 · owner, Prompt 94 follow-up, 12 Dec] The reminder to pick clients while past chats can still be brought in. */
describe('[P100-F2] the Connect WhatsApp reminder email', () => {
  const make = () => { const sender = new StubEmailSender(); return { sender, svc: new AccountEmailService(sender, new InMemoryEmailLogRepository(), 'https://tovira.io') }; };

  it('says how long is left, why, what happens after, and links to the picker', async () => {
    const { sender, svc } = make();
    expect(await svc.sendWhatsAppPickReminder('u1', 'rep@example.com', 12, 'wa-pick-1')).toBe(true);
    const [m] = sender.sent;
    expect(m!.subject).toBe('Pick your clients: about 12 hours left');
    expect(m!.text).toContain('about 12 hours left to bring in your past chats');
    expect(m!.text).toContain('you can still send older chats by export');
    expect(m!.text).toContain('https://tovira.io/app?view=connect');
    expect(m!.html).toContain('https://tovira.io/app?view=connect');
    expect(`${m!.subject}${m!.text}`).not.toMatch(/\u2014|AED|\$|USD/); // no em-dash, never currency
  });

  it('one hour reads as "1 hour"', async () => {
    const { sender, svc } = make();
    await svc.sendWhatsAppPickReminder('u1', 'rep@example.com', 1, 'wa-pick-1');
    expect(sender.sent[0]!.subject).toBe('Pick your clients: about 1 hour left');
  });

  it('NEGATIVE: sent once per connection; a new connection can be reminded again', async () => {
    const { sender, svc } = make();
    await svc.sendWhatsAppPickReminder('u1', 'rep@example.com', 12, 'wa-pick-1');
    expect(await svc.sendWhatsAppPickReminder('u1', 'rep@example.com', 11, 'wa-pick-1')).toBe(false);
    expect(await svc.sendWhatsAppPickReminder('u1', 'rep@example.com', 12, 'wa-pick-2')).toBe(true);
    expect(sender.sent).toHaveLength(2);
  });
});
