# Transaction startup and input latency

Measured against `4f306fb6` and `7109192f` on the same Linux host. These are individual headless
Chrome observations, not CI thresholds. The host also ran other test sessions, so small differences
are noisy. An optimized build matters even when measuring locally.

## Integration with selective sync

These timings predate selective catch-up and the keyboard changes in #84. The figures below describe
the original experiment. Selective sync now publishes a pull atomically and rejects an unreadable
pull. It supersedes the earlier 5 MiB replay batches and individual fallback. The performance work
checks alias references on the merged Loro diff and retains the grid and inspector changes. Recheck
timings against the integrated base before attributing any additional startup gains to the diff
check.

## Reproduction

Use a dedicated checkout, browser profile and port. Run `PORT=3211 run dev --port 3211` and
`run dev seed raw` once. Reuse an existing seed without resetting it. In a dedicated headless
`run browser` session, open `http://localhost:3211/unlock`, expand developer identities and select
`raw/alex`. Time the click to the first visible transaction row, then reload the same tab. Verify
1,000 transactions. Identity history matters. The measured vault already had roughly 200 encrypted
operations and some inspector rule cards. A pristine import alone will not reproduce that replay
cost.

For production, build and serve on the same port in sequence with the local HTTPS setup described in
`measure-grid.ts`. Keep the authenticated test tab for refresh. These measurements used a loopback
TLS proxy for Supabase, a locally trusted certificate for the server and the test browser forwarding
the HTTPS scheme for tRPC. No production identity or remote database is needed.

At 1800 × 1100, start at the top. Click Account on visible row 7, then 6, 5 and 4 without closing
the picker. Verify the portal belongs to the target row and field after each click. Escape and
repeat with Tags. Status uses a modal Radix Select. An outside click can dismiss it without opening
the next one, so time Status from closed and use Escape between samples. Focus the second
description, press ArrowDown eight times, then send 30 keydowns at 33 ms intervals followed by
keyup. Check that focus advances by all 30 rows. Measure wall time through two animation frames
after each discrete input or after the burst. This includes automation and frame scheduling, with a
roughly 33 ms floor. It does not measure compositor presentation. The separate scrolling harness
measures that.

| Operation                      | Dev before | Dev after | Optimized before | Optimized after |
| ------------------------------ | ---------: | --------: | ---------------: | --------------: |
| Reload to visible row          |  14,120 ms |  2,065 ms |        12,169 ms |        1,590 ms |
| ArrowDown median               |     150 ms |     67 ms |            51 ms |           34 ms |
| 30 repeated keydowns to settle |   6,041 ms |  1,350 ms |         1,047 ms |        1,009 ms |
| Account first open             |     754 ms |    353 ms |           219 ms |          118 ms |
| Account direct switch median   |     599 ms |    216 ms |           184 ms |           83 ms |
| Tags first open                |     235 ms |    118 ms |           118 ms |          100 ms |
| Tags direct switch median      |     321 ms |    216 ms |           150 ms |          100 ms |
| Status first open              |     619 ms |    152 ms |           151 ms |          118 ms |

The first development unlock was 13.25 s including 4.9 s of route compilation. A fresh browser
against the warmed development server after the changes took 3.09 s. Those unlock samples differ in
compiler state. Only the refresh measurements are comparable. Optimized first unlock was not
measured. Earlier profiled reloads under lighter load were 7.57 s in dev and 7.69 s optimized before
the fix. A second optimized reload after the change took 1.39 s.

## Follow-up review

Three alternating pairs of development runs compared `7109192f` and the refactor with a warm server
and the same headless tab. The host ran concurrent suites. Compare within these pairs only. Medians
in milliseconds include 24 individual key presses, three bursts, three first opens per picker, nine
direct switches per non-modal picker and six Status opens per version.

| Measurement                        |  7109192f |  Refactor |
| ---------------------------------- | --------: | --------: |
| Reload to visible row              |      2795 |      2754 |
| ArrowDown                          |       100 |        91 |
| 30 repeated keydowns to settle     |      2945 |      2040 |
| Account first open / direct switch | 436 / 313 | 370 / 280 |
| Tags first open / direct switch    | 203 / 280 | 202 / 266 |
| Status from closed                 |     345.5 |       313 |

All bursts advanced 30 rows and each popup belonged to the intended row. Burst times ranged from
1958 to 3010 ms before and 1544 to 2703 ms after. The ranges overlap and load changed during the
runs. These checks support retaining the performance work, without establishing another speedup. The
optimized and 100,000-row measurements predate this follow-up.

## Why scrolling work did not fix these paths

- On a 12.05 s development refresh, temporary performance measures showed 0.2 ms decrypting the
  snapshot, 6.8 ms importing it, 75 ms decrypting 411 operation deliveries and 1.31 s in 19 repair
  calls. The initial read and the mandatory post-join pull could return overlapping history. The
  server read vault operations in creation order without filtering out known entries by vector. A
  CPU profile put roughly two thirds of busy samples in alias checks, including two full tree
  conversions and recursive sorting per operation. The optimized build had the same bottleneck. The
  original optimization batched history and checked the merged Loro diff for alias changes. After
  #85, the diff check runs inside selective sync. The post-join pull, encryption, local queue and
  repair persistence still run.
- Virtualization bounded DOM count and scrolling, but moving a pin recreated the 600-row block, its
  display projection and TanStack row model. Repeated lookups sorted the same date again. The block
  now survives in-window focus changes and the cursor retains the last ordered day.
- Row subscriptions alone could not prevent parent renders from creating fresh callbacks and cell
  JSX. The memoized row now receives its own focus, selection, presence and editor state before
  binding callbacks. The active editor stays live for portal event ordering. Range outlines live in
  the overlay. Inspector remounts share the rule population until transactions or aliases change.
  React development checks, inspector rendering, popup layout and focus work remain measurable.

## Storage and scale

A disposable fixture ran five `populateScenario(state, "large", [memberHash])` calls in one new
Mirror draft with a linked synthetic owner and the default account. This uses the real import commit
path, UUIDs, five import records, repeated merchants, dates, statuses and integer amounts. Fixture
generation took about 115 s. The full encrypted snapshot measured 41,446,228 base64 characters and
the shallow snapshot 31,744,088. Sizes depend on the data and history.

The shared `encryptedDataSchema` in `src/server/schemas/vault-op.ts` caps each encrypted payload at
10,485,760 base64 characters (about 7.5 MiB of ciphertext). This applies to operations too. The
100,000-row fixture exceeds the limit even with a shallow snapshot. A client benchmark cannot
establish end-to-end sync support at that size. The built-in large scenario leaves headroom at
20,000 rows. Supporting larger payloads needs a storage and transport design, including recovery of
partial uploads, before changing the limit.

For the scale probe, load the disposable encrypted shallow snapshot locally into a detached Loro
document, run hydration repair and mount the real provider and transactions page without a sync
manager. Never upload it or replace a saved vault. The development grid exposed 100,001 rows
including the header. During tuning the local load and import took 2.0 s and repair 9.9 s before
React mount. Once mounted, single arrows had a 33 ms median and all 30 repeats finished in 994 ms.
This fixture had no matching inspector rules. Large same-day buckets, rule previews, document
materialization, import and repair remain size dependent. The interactive result is not a cold
startup or a server round trip.

A separate Bun 1.5.0 probe on the final cursor checked 1,800 round trips on this snapshot. It built
the index and census in 181 ms, then verified that each one-row slice agreed with its 600-row window
and that each ID mapped back to its exact position. The windows starting at 0, 49,900 and 99,400
took 3.74, 0.51 and 0.47 ms respectively. All 600 individual lookups per window together took 10.67,
1.96 and 3.93 ms. Under concurrent test load, decode, decrypt and import took 1.15 s, hydration
repair 27.31 s and constructing another Mirror 17.77 s. These are standalone CPU measurements,
separate from browser timings. Repeated whole-document materialization is still a major barrier to
fast startup at this size.
