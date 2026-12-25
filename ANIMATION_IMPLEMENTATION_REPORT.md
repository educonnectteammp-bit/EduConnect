# Opening animations and motion system: report

Final report of Phase 9, 25 December 2026. The design decisions and the details of every phase are in
[ANIMATION_IMPLEMENTATION_PLAN.md](ANIMATION_IMPLEMENTATION_PLAN.md).

## 1. Result

- The website opens with the EduConnect logo and name, in 2.2 seconds: on the first visit, and on every
  refresh of the start or login page (added on 25 December 2026 at the user's wish). A click, tap or
  key press skips it. The app starts underneath meanwhile.
- Sign-in, registration, all four dashboards, page changes, dialogs, menus, messages and buttons share
  one set of motions, in light and dark.
- Tests found no feature that stopped working. Sign-in, permissions, database and backend are
  unchanged.
- **Not finished: the Android opening screen has not been seen on a phone.** It is built and its rules
  are tested, but phones get it only through a new APK.
- **Nothing is committed, pushed or deployed.** The live sites do not have any of this yet.

## 2. Is it complete?

| #   | Condition from the request       | State                                                                       |
| --- | -------------------------------- | --------------------------------------------------------------------------- |
| 1   | Website opening animation        | Works                                                                       |
| 2   | Logo reveal                      | Works, with the navy and gold logo                                          |
| 3   | Brand name animation             | Works                                                                       |
| 4   | Role selection                   | Works                                                                       |
| 5   | Login transitions                | Work                                                                        |
| 6   | Dashboard entrance               | Works                                                                       |
| 7   | Admin                            | Works: restrained, 3 px and 40 ms between parts                             |
| 8   | Student                          | Works: 6 px and 60 ms                                                       |
| 9   | Parent                           | Works: calm, 3 px and 60 ms                                                 |
| 10  | Teacher                          | Works: quick, 6 px and 40 ms                                                |
| 11  | Mobile splash built or specified | Built and specified; not seen on a phone                                    |
| 12  | Page transitions                 | Work                                                                        |
| 13  | Micro-interactions               | Work                                                                        |
| 14  | Dark mode                        | Works                                                                       |
| 15  | Reduced motion                   | Works                                                                       |
| 16  | No existing feature broken       | All browser and unit tests pass (section 7)                                 |
| 17  | No unnecessary start-up delay    | Return visits within the 5% limit; first visit or refresh 2.2 s, can be cut |
| 18  | Performance stays smooth         | Yes, on a processor slowed four times in Edge                               |

## 3. Components created

| File                                                           | What it does                                                                |
| -------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `packages/ui/src/intro/`                                       | The website intro and start-up screen: Vite plugin, small script, HTML, CSS |
| `packages/ui/src/components/LoadingScreen.tsx`                 | The real loading state, with a note when the server is slow                 |
| `packages/ui/src/components/Presence.tsx`, `utils/presence.ts` | Let dialogs, panels and messages fade out before they go                    |
| `packages/ui/src/components/PopoverPanel.tsx`                  | One surface for notifications, account, search and "More"                   |
| `packages/ui/src/layouts/navMatch.ts`, `utils/usePageTitle.ts` | Name the open page in the browser tab and for screen readers                |
| `packages/ui/src/utils/useAfterClick.ts`                       | Shows a field error only after the click has landed, so buttons do not move |
| `mobile/src/components/Splash.tsx`, `mobile/src/lib/splash.ts` | The Android opening screen and its rules                                    |

Extended: `AppShell` (dashboard entrance, page fade), `AuthShell` (sign-in screens), `theme.css` and
`tokens.ts` (all durations and named motions), and the shared buttons, cards, charts, dialogs, menus,
tables and messages. The staff and student pages mostly gained a class name.

## 4. Routes

No address was added, removed or renamed, and no access rule changed.

| Route                                                                                    | What was added                                                  |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `/` and `/login`, not signed in                                                          | The intro, on the first visit and on every refresh              |
| `/login`, `/signup`, `/forgot-password`                                                  | Parts arrive in order; short change from one screen to the next |
| `/` signed in, all four roles                                                            | Dashboard entrance, once per sign-in or reload                  |
| Every signed-in page                                                                     | 220 ms fade, own page title, page name for screen readers       |
| Attendance, fees, results, events, documents, classes, reports, analytics, EduConnect AI | Entrance the first time the page is open                        |

A direct link to any other page opens without the intro.

## 5. Durations and libraries

| Motion                                        | Duration                                                  |
| --------------------------------------------- | --------------------------------------------------------- |
| Button press, hover, focus, things that leave | 150 ms                                                    |
| Cards, page change, dialogs, menus, messages  | 220 ms                                                    |
| Dashboard parts, bars, attendance ring        | 350 ms each, whole page within 650 ms                     |
| Gap between two parts                         | 60 ms; 40 ms for teachers and administrators              |
| Logo reveal                                   | 800 ms                                                    |
| Website intro                                 | 2,200 ms, first visit and refresh; reduced motion: 800 ms |
| Android opening screen                        | 1,750 ms on a cold start; reduced motion: about 1 s       |

**Libraries:** none added to the websites. All motion there is CSS and what the browser offers. The phone
app uses React Native's own `Animated` and Expo's free `expo-splash-screen`. Cost: ₹0.

## 6. Performance

Production build in Microsoft Edge, 390 px screen. The 4G and slow rows also slow the processor four
times. Median of five loads; the dashboard row is the average of four comparisons.

| Measure                                   | Before animations | Now      | Difference |
| ----------------------------------------- | ----------------- | -------- | ---------- |
| Return visit, login usable, cable         | 79 ms             | 80 ms    | none       |
| Return visit, login usable, fast 4G       | 1,523 ms          | 1,571 ms | 3%         |
| Return visit, login usable, slow mobile   | 4,050 ms          | 4,209 ms | 4%         |
| First visit, login usable, cable          | 79 ms             | 2,234 ms | the intro  |
| First visit, login usable, fast 4G        | 1,523 ms          | 2,657 ms | the intro  |
| First visit, login usable, slow mobile    | 4,050 ms          | 4,469 ms | 10%        |
| Student dashboard, figures shown, fast 4G | 2,402 ms          | 2,478 ms | 3%         |

"Before" in the dashboard row is the build from before the dashboard animations (Phase 6). "Return
visit" has an empty browser cache; with the files kept, there was no measurable difference (Phase 3).

- **Extra code, compressed:** 2.1 kB JavaScript and 1.4 kB CSS (limits: 4 and 3 kB), and 4 kB in the
  page itself for the start-up screen. The logo, 15 kB, is downloaded only when the intro plays.
- **Layout shift from animations:** 0.
- **Battery and memory:** no animation or timer runs on a page at rest. After repeated page changes,
  dialogs and menus no listener or page element is left over.
- **One short pause:** the first opening of the long "Add student" form takes about 0.1 s on a slow
  processor, while the form is built.

## 7. Tests

**Automatic:** 85 browser tests, of which 35 are new, and 354 unit tests for the websites; 34 unit tests for
the phone app. Type checks, lint and both production builds are clean.

**Final round, by script on the production build:**

- All 85 menu pages of the four roles, at 1280, 768 and 390 px, light and dark: 510 page views. No
  error, no refused request, no sideways scrolling, nothing left invisible or moving.
- One whole visit for each role on a touch phone (light) and a desktop (dark): intro, login, pages, Back,
  Forward, reload, direct link, close and open again, sign out, return. All eight pass.

| Asked for in the request              | How it was tested                                     | Result                      |
| ------------------------------------- | ----------------------------------------------------- | --------------------------- |
| First website visit                   | Browser test, whole visits, screens from 320 px up    | Pass                        |
| Return visit                          | Browser test, whole visits                            | Pass: no intro              |
| Refresh of the login page             | Browser tests on both sites, with and without a role  | Pass: intro every time      |
| Direct URL                            | Browser test, whole visits                            | Pass: no intro              |
| Session restored                      | Browser test, whole visits                            | Pass: straight to dashboard |
| Student, parent, teacher, admin login | Browser tests, whole visits                           | Pass                        |
| Registration                          | Browser tests: student, parent, steps, approval       | Pass                        |
| Login errors                          | Browser tests: wrong password, too many tries, server | Pass                        |
| Forgot password                       | Browser test with the emailed code                    | Pass                        |
| Dashboard loading                     | Browser tests, slow and failed data                   | Pass                        |
| Navigation, Back, Forward             | Browser tests, whole visits                           | Pass                        |
| Mobile browser                        | Edge as a touch phone                                 | Pass; no real phone         |
| Android cold and warm start           | Rules tested in code only                             | **Not tested on a phone**   |
| Light and dark theme                  | 510 page views, looked at the dashboards              | Pass                        |
| Reduced motion                        | Browser tests, all 85 pages                           | Pass: short fades only      |
| Slow network                          | Fast 4G and slow mobile, see section 6                | Pass                        |
| Failed backend                        | Browser tests, login, reset, registration, dashboards | Pass: explained, with retry |

**Fixed in this phase:** when the hosting service answers in place of EduConnect, for example while the
server restarts, people read "The server sent a response we could not read". It now says "EduConnect is
not available right now. Please try again in a minute."

## 8. Accessibility

- **Reduced motion:** nothing moves, grows or waits; only fades of 150 to 220 ms.
- **Keyboard:** every stop on 28 checked pages shows the focus, and the bars of a phone no longer cover
  it. After a dialog the focus returns to the button that opened it. Fields show the focus in Windows
  high contrast mode too.
- **Screen readers:** the intro is hidden from them, and the real page is there at once. Figures are in
  the page from the start and never count up. A new page is named aloud.
- **Contrast:** no text below 4.5 : 1 (large text 3 : 1) in either theme. Text on gradients could not be
  measured by script.
- **No flashing, sound or video.**

## 9. Remaining limitations

1. **Android:** the opening screen needs a new APK (version code 3), which the user has to approve. No
   phone or emulator was available. Before that build, six small Expo updates and the missing
   `expo-font` package should be sorted out, and cold and warm start tested on the phone.
2. **Safari and Firefox were not tested.** Free test copies were offered in this phase and the user chose
   to skip them. The motions are standard CSS. Where a browser does not know a newer part, such as the
   fade of a closing dialog, it is written to skip that part and show the result at once.
3. **No real screen reader and no real phone browser** was used.
4. **On a fast computer the first visit and each refresh of the login page take about two seconds
   longer**, unless the animation is skipped.
5. After deleting a row, the keyboard focus goes to the top of the page, because the button that opened
   the dialog no longer exists.
6. Dashboards still shift slightly (up to 0.04) when their data arrives. That is older than the
   animations.

## 10. Next steps, each with the user's approval

1. Look at the result on the local demo, then commit.
2. Push, which also deploys the live websites.
3. Build the new APK and test the opening screen on a phone.
