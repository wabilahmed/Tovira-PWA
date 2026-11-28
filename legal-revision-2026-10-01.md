# Legal revision — 2026-10-01

Applies to the published pages at `apps/web/privacy/index.html` and
`apps/web/terms/index.html`, both currently version `2026-09-22`.

**Both versions move this time.** `PRIVACY_VERSION` and `TERMS_VERSION` both
become `2026-10-01`. The terms change is small but real (change 7), and a terms
page whose version does not move after its text changes defeats the point of
having the constant.

**Procedure, in this order:**
1. Snapshot both current published pages into `legal-archive/2026-09-22/` using
   the documented procedure, before touching either live page.
2. Apply the changes below.
3. Re-stamp both pages to `Last updated: 1 October 2026` and bump both
   constants.
4. The reconcile guard should go green on the new values. If it does not, a page
   and its constant disagree and something was missed.

**One item must be verified before publishing — see the end.**

---

## What this revision may and may not claim

The voice-capture work closed every route a normal user would take to add an
audio file. It did not make audio ingestion impossible. Four holes remain open,
all requiring a technically capable, authenticated user acting deliberately:
posting a correctly-containered file to the voice endpoint with curl, playing a
recording aloud and re-recording it, an iPhone `.m4a` posted the same way, and
a hand-crafted file that slips under the byte cap.

So every sentence below stops at **"Tovira provides no route or feature for
adding an audio file from elsewhere."** Nothing claims audio can only come from
the device microphone, and nothing claims Tovira detects or prevents
circumvention. If a later draft drifts back toward the stronger claim, it is
wrong.

---

## Change 1 — Section 4. The redaction paragraph is currently false for voice

The published page says redaction happens before content is "seen by our AI
supplier." For voice that is untrue: audio must be transcribed before any number
in it can be recognised, so the recording reaches the transcription supplier as
spoken.

**Replace the whole paragraph beginning "We remove high-risk numbers before
anything is stored" with:**

> **We remove high-risk numbers from text before it is stored.** Every voice
> transcript, chat export and pasted message passes through automatic redaction
> before it is saved and before it is sent to the supplier that reads it and
> extracts facts. It removes Emirates ID numbers, card numbers, IBANs and bank
> account numbers, passport, visa and licence numbers, and login credentials,
> replacing them with a placeholder such as "[card ending 4421]". The original
> numbers are never stored in the text and never reach that supplier.
>
> Three limits we would rather state than let you discover.
>
> **A recording has to be transcribed before it can be redacted.** If you read a
> card number aloud in a voice note, the recording reaches our transcription
> supplier as you spoke it. The number is removed from the transcript before the
> transcript is stored, and it never reaches the supplier that extracts facts.
> But the recording itself was transmitted. This is inherent to every
> speech-to-text service and cannot be engineered away. Our transcription
> supplier is contracted not to train on what we send it. `[VERIFY — see the end
> of this document: whether the original audio file is retained, and for how
> long.]`
>
> **Images are stored exactly as you upload them.** A photograph is not
> redacted, not scanned, and not read by any AI supplier. If you photograph a
> passport page or an Emirates ID card and add it to a client, that image is
> stored as it is and shown back to you. It stays in our storage, is visible
> only to you, and is never transmitted to any outside model. Please do not
> upload documents you would not want stored.
>
> **Detection depends on recognisable form.** Some numbers are caught by their
> own structure — an Emirates ID, a valid card number, a UAE IBAN. Others are
> only caught when a nearby word identifies them, such as "account number" or
> "passport". A bare string of digits with nothing around it to identify it is
> left alone, because removing every unlabelled number would also remove prices,
> plot numbers and areas, and the service would stop working. We test this
> regularly against deliberately difficult examples and record the result.

---

## Change 2 — Section 3. Voice notes are recorded in Tovira only

**Replace the first bullet under "What you capture":**

> - Voice recordings made in the app, and the text transcribed from them

**With:**

> - Voice notes you record inside Tovira, and the text transcribed from them.
>   Tovira provides no way to add an audio file from anywhere else: there is no
>   upload, no share-in from another app, and any audio inside a chat export you
>   upload is discarded without being read or transcribed. A voice note is
>   limited to about ten minutes, because it is meant as your own note after a
>   meeting.

---

## Change 3 — Section 4. Add to "What we deliberately do not collect"

> **We do not take in recordings made elsewhere.** Tovira has no feature for
> adding an audio file from another app, a file picker, or a share sheet. Voice
> capture exists so you can make your own note after a meeting. Using it to
> reproduce a recording of another person is prohibited by our Terms.

---

## Change 4 — Section 10. Corrections for non-users

The bullets under "What we do to protect you regardless" currently promise more
than the product delivers.

**Replace:**

> - ID, card and bank numbers are removed before your messages are stored

**With:**

> - ID, card and bank numbers are removed from the text of your messages before
>   they are stored, subject to the limits described in section 4
> - Tovira has no feature for adding an audio recording from another app, and
>   our Terms prohibit users from uploading a recording of another person.
>   Users may only record their own notes inside the app.
> - Photographs are not redacted. They are stored as uploaded and are never sent
>   to any AI supplier.

---

## Change 5 — Section 3. Add what we collect from people requesting access

**Add as a new block at the end of section 3:**

> **When you ask for access to Tovira.** Access is currently by request rather
> than open signup. If you ask for access we collect your name, work email
> address, phone number, company name, your role, whether you own or are
> employed by that company, your trade licence number if you own it, what kind
> of client conversations you intend to upload, roughly how many, and the
> confirmation you tick before submitting. We also record your IP address and
> browser information, and the referral code if you arrived through one.
>
> If you are employed rather than an owner, we ask you by email for your
> company's no-objection certificate. That document is held in the email
> correspondence and is used only to decide whether to grant you access.
>
> We use all of this to decide whether to approve your request and to create
> your account if we do. We do not use it for marketing and we do not share it.

---

## Change 6 — Section 7. Retention rows

**Add to the retention table:**

| Data | Retention |
|---|---|
| An access request we declined, or one never acted on | 90 days from the date of the request, then deleted |
| An access request we approved | Kept while the resulting account exists. It is the record of who was authorised to upload client conversations, and on what basis. |
| A no-objection certificate sent to us by email | Kept while the resulting account exists; deleted within 90 days if access is declined |

---

## Change 7 — Section 5. Lawful basis row

**Add to the basis table:**

| What we do | Why | Basis |
|---|---|---|
| Assess a request for access and record who was authorised to upload client conversations | To decide whether to grant access, and to keep evidence that the person had authority | Steps taken at your request before entering a contract; legitimate interests |

---

## Change 8 — TERMS OF SERVICE. The voice-note clause

This replaces the clause added for counsel's comment 13. The product now
enforces what that clause could only ask for, so the obligation becomes simpler
and stronger.

**Replace the existing voice-note clause with:**

> **Voice notes.** Tovira's voice capture is for recording your own notes, in
> the app, about a meeting or conversation you took part in. You may not use it
> to reproduce a recording of another person, whether by playing a recording
> back, by any technical means of submitting audio to the Service, or
> otherwise. Tovira provides no feature for adding an audio file recorded
> elsewhere, and attempting to circumvent that is a breach of these Terms.
>
> Recording another person without their consent may be a criminal offence in
> the United Arab Emirates. You are responsible for your own compliance.

That last sentence is deliberate. It is true, it is the real reason for the
restriction, and a rep who reads it is more likely to comply than one who reads
a clause about acceptable use.

---

## Deliberately not changed

**The retention position in section 7.** Counsel ruled 12 months by default and
24 with documented justification, and the page still says conversation content
is kept while the account is open. That stays until the deletion schedule is
built. Publishing a 12-month promise the product does not keep would be worse
than the contradiction it fixes. The DPIA already tracks this as an open gap.

**The export promise in section 13.** True today, because every account is a
solo account. It stops being true for team members when organisation accounts
ship, and gets scoped then.

---

## Verify before publishing

**Does the original voice recording survive transcription, and for how long?**

Section 3 lists voice recordings as something we collect, and section 7 keeps raw
conversation content while the account is open. Redaction runs on the transcript,
not on the audio. So a number spoken aloud is most likely still sitting in the
stored audio file, unredacted, for as long as the account exists.

If so, Change 1 understates it and must say plainly that the recording is kept as
recorded, and that a number spoken aloud remains inside it.

Ask Claude Code, findings only:

> After `transcribeNote` completes, what happens to the original audio object at
> `note.audioKey`? Is it deleted, retained, or retained for a period? If
> retained, for how long, what deletes it, and does account deletion remove it?
> Confirm from code, not from the retention policy text. Findings only, no code.

Do not publish until that is answered. The DPIA's voice residual needs the same
correction — it currently says the identifier "is removed before storage", which
is true of the transcript and may well be false of the audio.
