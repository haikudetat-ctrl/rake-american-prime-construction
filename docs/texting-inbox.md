# Texting inbox: the conversation screen

The inbox list and the conversation screen now follow Figma V2 frames 58, 59 and 60 ("American Prime everyday work"), plus the behaviour a static frame can't show: where the screen opens, what happens while a reply is going out, and how new texts arrive.

Nothing underneath moved. The `messages` table, `send_text`, the consent rule from Dec 28, opt-outs, the outbox and the Twilio webhooks are untouched. There is no migration, no new environment variable and no Twilio setting to change.

## What changed for the office

- **It opens at the newest text.** The history scrolls inside the screen and the reply box stays put, on a phone just above the tab bar. Before, the page opened at the oldest text and the reply box was at the very bottom: on a 26-text conversation that was two full screens of scrolling on a phone.
- **A reply shows the moment Send is pressed**, marked "Sending…", and turns to "Sent" by itself. If the database refuses it (they replied STOP, they never agreed to texts, it is too long), the reason shows above the reply box and the words go back into it.
- **New texts arrive without a reload**, in the list and in an open conversation, and the Inbox badge keeps up. If you have scrolled up to read, the screen stays where you are and a "New text" button appears.
- **A text that didn't go out is red**, says why, and has "Try again". The inbox list flags the conversation "Not delivered".
- **The screen says up front when a number can't be texted**, in place of the reply box: they replied STOP, they haven't agreed to texts, or the check failed. Before, the consent rule only showed as an error after writing the message.
- **The reply box grows with the text**, counts characters, and past one text says how many texts the carrier will bill ("sends as 2 texts"). On a computer Enter sends and Shift+Enter adds a line. On a phone Return adds a line and Send sends.
- **Texts are grouped by day** ("Today · Dec 31") with a clock time on each, instead of a full date on every bubble.
- **On a phone the lead and customer links are in the header.** Before, they were in the rail, which on a phone sat under the whole conversation. Frame 59 has no rail on phones, so there it is no longer shown: its links moved up, and the short legend of what each status means is desktop only.
- **The inbox list** shows a time ("9:12 AM", "Yesterday", "Mon") instead of a date and time, names a photo-only text "Photo", and shows a stranger by number instead of the placeholder "New texter +1…".
- **"Text a number"** on the inbox now opens that number's conversation instead of sending from a blank form. The conversation shows what was said before and whether the number can be texted at all.
- **Long conversations load the newest 200 texts**, with "Show earlier texts" for 200 more at a time. Before, the page loaded the *first* 300 in date order, so past 300 texts the newest ones would not have shown.

## How it works

| Piece | Where | Why it is the way it is |
| --- | --- | --- |
| The frame | `app/office/inbox/_frame.tsx` | As tall as the window, less the office shell around it. The shell's padding is in the CSS. Where the frame starts is measured, because the shell shows a banner above the page while prices are unconfirmed and CSS can't know its height. |
| The history | `app/office/inbox/_conversation.tsx` | A reversed flex column. The browser itself starts it at the bottom and keeps it there as texts arrive, so there is no script scrolling it after load and no jump. |
| Sending | `_conversation.tsx`, `app/office/inbox/actions.ts` | React's `useOptimistic` shows the reply while the server function `sendTextInline` runs `send_text`, drains the outbox and revalidates. If the script hasn't loaded, the form still posts to the older redirecting `sendText`. |
| Staying current | `lib/phone/pulse.ts`, `app/api/inbox/pulse/route.ts`, `_live.tsx` | The page works out a short fingerprint of what it showed. The browser asks for the current one every few seconds and reloads the page's data only when it differs. No socket, and no Supabase client in the browser, which this app has never had. |
| Words and dates | `lib/phone/thread.ts` | Pure functions, tested. Dates are built from numeric parts so the server and the browser produce the same string. |
| Segment count | `lib/phone/segments.ts` | The one place the Twilio calculator is imported. Loaded only once a reply passes 70 characters. |
| Preview | `/dev/inbox` | The real components with synthetic texts, for review on a preview deploy: no sign-in, no database, nothing sent. 404 in production, like `/dev/kit`. |

Every send still goes through `send_text`, which re-checks staff role, opt-out, consent and length in the database. The screen's own checks only say so earlier.

## Open source: what was adopted, what was passed over

The brief was to look for open source before building. Short version: the screen itself was not worth importing, one fiddly rule set was.

| Option | Verdict | Why |
| --- | --- | --- |
| [`sms-segments-calculator`](https://www.npmjs.com/package/sms-segments-calculator) 1.3.1 (Twilio, MIT) | **Adopted** | The rules for how a text is split and billed are easy to get wrong: 160 characters in one text but 153 per part after that, some characters counting double, one emoji dropping every part to 70. This is Twilio's own calculator. One dependency of its own (`grapheme-splitter`, MIT). 12.5 KB gzipped, loaded on demand. |
| Lucide icons 1.70.0 (ISC) | **Adopted**, copied | Three icons added to `app/_ui/icon.tsx` the way the existing ones were, instead of adding the package. |
| CSS `field-sizing: content` | **Used** instead of a library | The reply box grows by itself in current Chrome, Safari and Firefox. A few lines of script cover older browsers. That replaces `react-textarea-autosize`. |
| [Chatwoot](https://github.com/chatwoot/chatwoot) (MIT community edition) | Passed over | A full support desk: Rails, Vue, its own Postgres, Redis and a Sidekiq worker. It would hold a second copy of every conversation outside Rake, and its sends would not pass through Rake's consent rule, opt-outs, outbox or lead matching. Good reference for features (assignment, private notes, saved replies). |
| [Business Phone Inbox](https://railway.com/deploy/business-phone-inbox) (WCAP Works) | Passed over | Closest in purpose: a self-hosted team inbox for calls, texts and voicemail on Twilio. Same objection: it is a separate app with its own worker and database. Read from its deploy page only; its repository could not be opened from the build environment. |
| `@chatscope/chat-ui-kit-react` 2.1.1 | Passed over | The most complete chat component kit, but its stylesheet package was last updated in 2022, it brings its own CSS and FontAwesome, and restyling it to the Figma tokens is more work than the four components it would replace. |
| `react-chat-elements` 12.0.18 | Passed over | Its peer dependencies pin React 18. This app is on React 19. |
| shadcn-style chat kits, Vercel AI Elements, `assistant-ui`, Supabase UI "Realtime Chat" | Passed over | Built for AI chat or chat rooms, and they assume shadcn/Radix, which this repo does not use. |
| `use-stick-to-bottom` 1.1.6 | Passed over | Solves keeping a scroller pinned while text streams in. A reversed flex column does that for whole messages with no script. |
| `swr` | Passed over | Considered for the polling. The check is about forty lines and has to stop when the tab is hidden and slow down when idle, which is the part a library would not have written for us. |
| `react-virtuoso`, `linkifyjs` | Not needed yet | 200 texts a page renders fine without virtualising. Linking URLs inside texts is a possible follow-up. |

## Costs and tradeoffs worth knowing

- **Polling.** An open conversation checks every 5 seconds for the first 2 minutes after anything changes, then every 15 seconds, then every 30 after 10 quiet minutes. The list checks at 10, 20 and 30. Nothing runs while the tab is hidden. Each check is one function call plus the proxy's session refresh, and six or seven small Supabase requests (two auth checks, the membership and profile reads, two or three reads on `messages`). A tab left open and idle for an 8 hour day is roughly 1,000 checks. That is small next to plan allowances, but it is not zero, and it is per open tab.
- **Indexes.** The conversation's reads use `messages_thread_idx` and `messages_unread_idx`. Two of the list's three reads (newest text overall, count of texts still queued) have no index of their own. At this table's size that is nothing. If `messages` reaches hundreds of thousands of rows, add one on `(company_id, created_at)`.
- **Read receipts for us.** A text that arrives while its conversation is open on a visible screen is marked read, as in any messenger. A hidden tab does not check, so it stays unread there.
- **First text to a new number is two steps**: enter the number, then write in the conversation. The old one-step form let you write a message the consent rule would then refuse.
- **Room on a phone.** At the visible height of an iPhone 15 in Safari with the address bar showing (about 660px) the history gets about 310px, three or four texts, because the header, reply box and tab bar are fixed, as drawn in frame 59. The header was tightened to the frame's height with finger-sized tap boxes kept. If it still feels tight in use, the cheapest wins are a one-row reply box (about 55px) and hiding the tab bar inside a conversation (about 75px). Both depart from the design, so they were left alone.
- **The segment count assumes Twilio's Smart Encoding is on** (a Messaging Service setting that swaps curly quotes and long dashes for plain ones). If it is off, a text containing those can cost more parts than the note says.
- **"Sent" still means Twilio accepted it, not that it arrived.** See the first follow-up.
- **JavaScript.** The reply box needs it for the instant reply, the counter and Enter to send. Without it the form still posts and the page reloads with a notice, as before.

## Verification (2026-12-31)

- `npm run lint`: passed.
- `npm run typecheck`: passed.
- `npm test`: 53 files, 546 tests passed (main: 50 files, 467 tests). The three new files cover the day and time labels, statuses, previews, the texting gate, paging, both pages rendered on the server with a recording fake Supabase client, the pulse route, both actions, and every state of the conversation component.
- `npm run build`: passed (70 pages), with the Supabase variables pointed at a local stand-in.
- `npm run db:test`: **not run here** (no Postgres or pgTAP in the build environment). No SQL changed. CI ran it on the pull request's first push and it passed.
- **Chrome, real pages**: the production build against a throwaway stand-in for Supabase Auth and PostgREST (synthetic data, in memory, kept outside the repo), signed in as an office user. 28 of 28 checks: the list and its pills; a text arriving in the list by itself; opening a conversation and the badge catching up; a reply showing as "Sending…" then "Sent" exactly once through the real server function; an inbound text appearing in an open conversation and being marked read; a later failure showing with its reason; STOP closing the reply box by itself; "Text a number" for a number that can't be texted and for a bad number; the calls tab; phone layout; "Try again".
- **Chrome, synthetic preview** (`/dev/inbox`): 34 of 34 checks on scrolling, the "New text" button, the reply box growing, Enter and Return, refusals and layout at 390 and 1440 wide. Two console 404s were ignored in every browser run because neither is this change's: `/favicon.ico`, which the repo doesn't have, and the Vercel Analytics script, which only exists on Vercel.
- **WebKit 27.2** (the Playwright build of the engine behind every iPhone browser), same production build: 23 of 23 checks on the preview and the real pages at an iPhone 15 size and at 1440 wide, including opening at the newest text, holding position while reading, sending, and the reply box growing.
- **With the unconfirmed-prices banner showing**: the page does not scroll and the reply box clears the tab bar at 390x844, 360x640, 1440x1024 and 1280x720. Before the frame measured its position, Send sat 46px under the tab bar on a phone in that state.
- **Dark theme**: viewed at phone size. Every text and background pair in the conversation computes to 4.5:1 or better in both themes, except the Send button while it is dimmed for an empty box.
- **Header tap boxes**: 36px tall or more (Call 44px), none overlapping, at 320, 390 and 1440 wide in both engines.
- **Jan 2, one change after the runs above:** day labels no longer spell out last year for recent days. On Jan 2 a conversation from that Thursday read "Dec 31, 2026"; it now reads "Thu · Dec 31". Lint, typecheck and the unit tests were re-run. The browser runs were not repeated for this one-function change.

Not verified, and worth a look on the preview before merging:

- **A real iPhone.** WebKit on Linux is the same engine but not the same browser: the on-screen keyboard, the collapsing address bar and the home indicator were not exercised.
- **The real Supabase project and real Twilio.** Nothing was sent, no production data was read, and the stand-in does not enforce row-level security. The page tests and the stand-in both assume `can_text` and `send_text` behave as their migrations say.
- **Screen readers.** The history is a `log` region and each text names who said it, but no screen reader was run.

Screenshots are from the built app in the real office shell, with synthetic texts served by the stand-in:

| | Phone | Desktop |
| --- | --- | --- |
| Conversation, before | [main](screenshots/inbox-conversation-before-mobile.png) | |
| Conversation | [after](screenshots/inbox-conversation-mobile.png) | [after](screenshots/inbox-conversation-desktop.png) |
| Writing a long reply | [after](screenshots/inbox-reply-mobile.png) | |
| They replied STOP | [after](screenshots/inbox-paused-mobile.png) | |
| Inbox list | [main](screenshots/inbox-list-before-mobile.png), [after](screenshots/inbox-list-mobile.png) | |

## Follow-ups, in the order I would do them

1. **Delivery receipts.** Today "Sent" is the last thing the screen can say. Twilio posts `delivered`, `undelivered` and an error code to a status callback. That needs a migration (the `messages.status` check allows four values), a signature-checked webhook, and `statusCallback` set where the outbox sends. The screen already has words for both new statuses. Left out of this change because it touches the schema and the sending path, and this one touches neither.
2. **Saved replies.** "On our way", "Does 2 PM work?", the review link. Both inbox apps surveyed above ship them, and it is small: a table, a picker above the reply box.
3. **Photo previews.** Received photos open in a new tab, as the design draws them. Thumbnails mean loading strangers' images automatically, so decide on that first.
4. **Calls tab.** It still reloads only on navigation. It can use the same pulse.
5. **Sending a photo**, linking URLs in texts, and assigning a conversation to a person, if the office asks.

Supabase Realtime instead of polling is possible but not obviously better here: it needs a Supabase client in the browser and `messages` in the realtime publication, for a screen two or three people have open.
