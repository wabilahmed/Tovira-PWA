-- 0123_choose_your_messages.sql: [P96 · owner, Prompt 91, 30 Nov] "Choose your messages": a rep picks how many messages a
-- month their plan has (1,000 to 50,000 in steps of 100) and whether it is billed every month or every year.
--   plan_messages / plan_interval: what the subscription has NOW. NULL = no chosen number (a trial, free access from
--     Admin, a subscription from before the change): the account has the default.
--   pending_plan_messages / pending_plan_interval / pending_effective_at: a change that has been set but has not started
--     (a lower number or "Start next month" from the next renewal, a yearly raise from the next monthly refill, a switch
--     to yearly at the end of the month). Stripe already holds it for the next renewal.
--   plan_schedule_id: the Stripe subscription schedule behind a pending monthly-to-yearly switch.
--   plan_change_started_at: set while a change is being charged, so a second tap cannot start a second charge.
-- subscriptions is system-managed (no RLS), as before. Every existing row keeps NULL in all of them.
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS plan_messages integer;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS plan_interval text;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS pending_plan_messages integer;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS pending_plan_interval text;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS pending_effective_at timestamptz;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS plan_schedule_id text;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS plan_change_started_at timestamptz;
