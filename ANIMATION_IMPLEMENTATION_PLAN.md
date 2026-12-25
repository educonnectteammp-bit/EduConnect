# Opening animations and motion system: plan

Written in Phase 1, 23 December 2026. Each phase starts only after the user approves it.

| Phase                            | State                                            |
| -------------------------------- | ------------------------------------------------ |
| 1. Audit and plan                | Done                                             |
| 2. Motion system                 | Done, 23 December 2026                           |
| 3. Website intro                 | Done, 23 December 2026                           |
| 4. Android splash                | Built, 23 December 2026; not yet seen on a phone |
| 5. Sign-in and registration      | Done, 23 December 2026                           |
| 6. Dashboards and pages          | Done, 23 December 2026                           |
| 7. Small interactions            | Done, 23 December 2026                           |
| 8. Performance and accessibility | Done, 25 December 2026                           |
| 9. Final testing                 | Done, 25 December 2026; Android not on a phone   |

Sections 2 and 3 describe the project before Phase 2. The results are in
[ANIMATION_IMPLEMENTATION_REPORT.md](ANIMATION_IMPLEMENTATION_REPORT.md).

## 1. Summary

- **No animation library is needed.** CSS animations cover everything on the website. On the phone,
  React Native's built-in `Animated` is enough.
- **The website intro starts before the app's code has downloaded.** It is part of the first HTML
  file, so it fills time that is an empty screen today.
- **It plays on the first visit and on every refresh** of the start or login page, for visitors who are
  not signed in, and takes about 2.2 seconds. A click or key press skips it.
- **The Android splash needs a new APK.** The installed app still shows Expo's placeholder picture,
  not the EduConnect logo.
- **One question still needs the user's answer** (section 11): when to build the new APK.

## 2. What exists today

### Logo

| Where                                       | Logo                                              |
| ------------------------------------------- | ------------------------------------------------- |
| Phone app icon (`mobile/assets/`)           | The user's own logo: navy and gold, book and cap  |
| Website header, sign-in page, browser tab   | Orange tile with a cap, made for the web redesign |
| Phone welcome and sign-in screens           | Maroon tile with the letter "E"                   |
| Phone native splash (local Android project) | Expo's placeholder: grey circles on a grid        |

The user's logo reads clearly on cream (navy on cream is 15.1:1). On the dark theme the navy almost
disappears (1.1:1), and `splash-icon.png` shows a faint box around the logo. In dark mode it
therefore needs a cream tile behind it. At header size (40 px) its small icons are not readable.

### Motion and theme

- `packages/ui/src/styles/theme.css` has four animations: fade 180 ms, rise 180 ms, sheet 220 ms and
  drawer 200 ms. There are no shared duration or easing tokens.
- Buttons, cards, table rows and menu items already have short colour or shadow transitions. The
  durations are set separately in each file.
- Charts, meters and the attendance ring appear at their final value with no motion.
- Reduced motion shortens every animation to 0.01 ms but **does not remove delays**. A staggered
  entrance would still make those users wait, so this must be fixed first.
- A saved theme choice is applied only once the app's code runs. Someone who chose dark on a light
  phone sees a cream screen first. All visitors see an uncoloured screen until the stylesheet
  arrives.

### Start-up and sign-in

- `admin/` (administrators and teachers) and `portal/` (students and parents) are two sites on two
  addresses. Each has its own `index.html`, `main.tsx` and router.
- The portal's `/login` already shows Student, Parent and Teacher cards. The Teacher card opens the
  staff site, which is a different address, so that step **is** a page load and must stay one.
- With a saved session the app asks the server who the user is, showing "Checking your session…".
  The dashboard follows. The user is never sent to the login page during this.
- If the server doesn't answer within 15 seconds, the page says "We can't reach EduConnect" with
  **Try again**, and the session is kept.
- The free API host sleeps when idle and needs about a minute to wake. The first visitor after a
  quiet period can therefore see that error although nothing is broken.
- The live sites' security policy blocks scripts written inside the HTML page. Inline styles are
  allowed, so the intro's small script must be a separate file.

### Android app

- One Expo app (SDK 58) serves students, parents and teachers. There are not three apps, and
  administrators use the website.
- Its look is still maroon and gold. The peach design is only on the web.
- `app.config.ts` has no splash settings, so `splash-icon.png` is never used. The released 1.1.0 APK
  was built from the same settings and probably shows the same placeholder. I did not open that APK.
- While the session is checked, the app shows a spinner. With a slow server this can last 20 seconds
  with no explanation.
- Reduced motion is already read from the phone's settings (`mobile/src/lib/theme.tsx`).

## 3. Measurements before the work

Production build of the sign-in page on a 390 px screen, served locally with the live site's
compression and security policy. Median of three loads in Microsoft Edge. The 4G rows also slow the
processor four times to resemble a cheap phone.

| Page, connection    | First paint | Page readable | Downloaded |
| ------------------- | ----------- | ------------- | ---------- |
| Portal, fast cable  | 56 ms       | 152 ms        | 228 kB     |
| Portal, fast 4G     | 552 ms      | 1,880 ms      | 228 kB     |
| Portal, slow mobile | 1,384 ms    | 4,200 ms      | 228 kB     |
| Staff, fast cable   | 80 ms       | 240 ms        | 241 kB     |
| Staff, fast 4G      | 600 ms      | 2,164 ms      | 241 kB     |
| Staff, slow mobile  | 1,416 ms    | 4,688 ms      | 192 kB     |

The last row's download figure is lower, probably because a file had not finished when it was read.

Main code file: portal 550 kB, staff 595 kB (180 kB compressed). Layout shift: 0.001 or less.

What a signed-in student sees on the local demo (development build, so only the order and the waits
matter):

| Server        | Sequence                                                                  |
| ------------- | ------------------------------------------------------------------------- |
| Normal        | empty → "Checking your session…" → grey placeholders → dashboard at 1.1 s |
| 1.5 s slower  | the same, dashboard at 4.2 s                                              |
| Never answers | "Checking your session…" until 15.8 s, then "We can't reach EduConnect"   |

**What this means:** on fast 4G the page is empty for about 1.3 seconds after the first paint. The
intro uses that time. On a fast computer it does add about two seconds each time it plays, which is
why it can be skipped.

## 4. Motion system (Phase 2)

Tokens go in `theme.css`, mirrored in `packages/ui/src/tokens.ts`:

| Token             | Value                         | Used for                                      |
| ----------------- | ----------------------------- | --------------------------------------------- |
| `--motion-fast`   | 150 ms                        | Button press, hover, focus, icon colour       |
| `--motion-normal` | 220 ms                        | Cards, page change, dialogs, menus, toasts    |
| `--motion-slow`   | 350 ms                        | Dashboard sections, progress and chart growth |
| `--motion-intro`  | 800 ms                        | Logo reveal in the intro                      |
| `--ease-enter`    | `cubic-bezier(0.22,1,0.36,1)` | Things that appear                            |
| `--ease-exit`     | `cubic-bezier(0.4,0,1,1)`     | Things that leave                             |
| `--ease-move`     | `cubic-bezier(0.4,0,0.2,1)`   | Things that change place                      |

The existing animations move to these tokens, and separate values such as `duration-200` are
replaced.

**Reduced motion:** no movement or scaling, no delays, no looping decoration. A short fade is
allowed. Loading is always written in words as well, because a spinner stops moving in this mode.

### What Phase 2 built

- **Tokens** in `theme.css` and `tokens.ts` (`motion`, `easings`), plus `--motion-step` (60 ms), the
  gap between neighbours in a staggered entrance.
- **Every transition without its own duration** now uses `--motion-fast` and `--ease-move`. Popovers,
  toasts, dialogs, their backdrop and the menu drawer moved from 180–200 ms to `--motion-normal`.
- **Classes in use:** `lift` (linked cards rise 2 px under a mouse) and `press` (buttons shrink to 98%).
- **Classes for later phases:** `stagger`, `animate-enter`, `animate-pop`, `animate-grow-x` and
  `animate-grow-y`, all in use since Phases 6 and 7.
- **Reduced motion:** entrances are a 150 ms fade, delays are removed, and placeholders and typing
  dots hold still. Buttons and cards no longer move. A spinner fades slowly in place instead of
  freezing.
- **`motion.test.ts`** fails if a page sets its own duration, uses an unnamed animation, or adds one
  without a reduced-motion version.

The compressed stylesheet grew by 0.2 kB. Pages look the same as before once they have settled.

Suggested components and where each one ends up:

| Name in the request       | Implementation                                                             |
| ------------------------- | -------------------------------------------------------------------------- |
| EduConnectIntro           | `packages/ui/src/intro/`: markup, CSS and a small script                   |
| EduConnectLogoReveal      | Part of `intro.html` and `intro.css`                                       |
| WebsiteSplash             | `boot.js` and `boot.html`; no React, so it works before the app has loaded |
| MobileSplashSpecification | `mobile/src/components/Splash.tsx`; built, not only specified              |
| RoleSelectionTransition   | CSS in `AuthShell` and the role cards in `AuthPages.tsx`                   |
| DashboardEntrance         | The `stagger` class, played only on a page `AppShell` marks as new         |
| PageTransition            | Small hook used by `AppShell` when the address changes                     |
| AnimatedStatCard, Modal   | Existing `StatCard` and `Modal`, extended; no second version               |
| AnimatedProgress          | One shared fill used by the attendance, fee and chart bars                 |
| LoadingIndicator          | `LoadingScreen`, now used by `RequireAuth`                                 |

## 5. Website intro (Phase 3)

### Timeline

| Time           | What happens                                                                         |
| -------------- | ------------------------------------------------------------------------------------ |
| 0–400 ms       | Cream to peach background, two soft shapes fade in                                   |
| 100–900 ms     | Logo fades in, 92% → 100%, rises 12 px, with an orange and lavender glow             |
| 800–1,300 ms   | The name "EduConnect" fades in and rises 8 px                                        |
| 1,200–1,800 ms | Student, parent, teacher and admin icons below the name, joined by thin curved lines |
| 1,890–2,200 ms | The logo and name leave, then the background fades out over the real page            |

The icons sit below the name because the user's logo already has its own ring of small icons.

### When it plays

| Situation                                            | Result                                    |
| ---------------------------------------------------- | ----------------------------------------- |
| First visit to `/` or `/login`, not signed in        | Full intro                                |
| Refresh of `/` or `/login`, not signed in            | Full intro, every time                    |
| Later visits, back or forward                        | No intro                                  |
| Signed in                                            | No intro; straight to the right dashboard |
| Any other address, e.g. a verification or reset link | No intro                                  |
| Staff site opened from the portal's Teacher card     | No intro; it already played in the portal |
| Reduced motion                                       | Same picture, no movement, 0.8 s in all   |
| Data saver on, or the browser stores nothing         | No intro                                  |

The refresh row is the user's wish of 25 December 2026; until then a refresh did not play it. A refresh
key that is still held down does not skip it.

"Already seen" is one display preference in the browser (`educonnect.intro`), stored like the theme
choice (ADR-051). The script only checks **whether** a saved session exists. It never reads or
changes it.

### How it works

Everything is in `packages/ui/src/intro/`, one source for both sites:

| File                      | What it does                                                                                                   |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `plugin.ts`               | Vite plugin; puts the parts below into each `index.html`                                                       |
| `boot.js`                 | 0.6 kB script that runs first: applies the saved theme, decides whether the intro plays, removes it afterwards |
| `intro.html`, `intro.css` | The animation, in CSS only. It also ends by itself, so it can never stay in the way                            |
| `boot.html`               | "Loading EduConnect…" and the message for code that did not load. The app replaces it with its first page      |
| `logo.webp`               | The user's logo, 15 kB, made from `mobile/assets/logo-source.jpg`                                              |

- **The app starts underneath as usual.** Nothing waits for the intro: not sign-in, not data, not
  routing. After 2.2 seconds the intro leaves, whether or not the app is ready. If it is not ready,
  the real loading screen is there.
- **The logo stands on a white tile** in light and dark, like the phone's icon. It is drawn for a
  white background.
- **The name is drawn as outlines** of the site's own typeface, so no font has to load first.
- **The app's stylesheet now comes after the start-up screen** in the page, so the first paint no
  longer waits for it. The app's code still does: no page is ever drawn unstyled.

### Honest loading and error states

| Situation               | What the visitor sees                                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------- |
| Server slow             | "Checking your session…"; after 4 s also "The server may be waking up. This can take a minute."    |
| Server silent for 15 s  | The existing "We can't reach EduConnect" page with **Try again**                                   |
| Session expired         | The existing login page with its message                                                           |
| App code slow           | After 1.2 s: "Loading EduConnect…"                                                                 |
| App code failed to load | At once, or after 15 s without an answer: "EduConnect has not loaded yet" with **Reload the page** |

The words "connected" or "ready" are never shown.

### Accessibility

- The intro is decoration: hidden from screen readers and never focused. The real page is available
  to them immediately.
- A click, tap or key press ends it. Typing into the login box is not lost, and the click does not
  press anything underneath.
- No flashing, and no sound or video.

### Measured result

Same method as section 3, portal login page, median of five loads.

| Connection           | Visit                    | First paint | Page usable |
| -------------------- | ------------------------ | ----------- | ----------- |
| Fast 4G, cheap phone | Before the intro existed | 548 ms      | 1,636 ms    |
| Fast 4G, cheap phone | First visit              | 528 ms      | 2,709 ms    |
| Slow mobile          | Before the intro existed | 1,396 ms    | 4,179 ms    |
| Slow mobile          | First visit              | 1,072 ms    | 4,542 ms    |
| Fast cable           | Before the intro existed | 48 ms       | 144 ms      |
| Fast cable           | First visit              | 64 ms       | 2,252 ms    |

- **Returning visitors**, whose browser has kept the files, see the page as fast as before: 451 ms
  (was 472) on fast 4G and 668 ms (was 658) on slow mobile. The differences are noise.
- **A returning visitor with an empty browser cache** waits about 5% longer on slow mobile
  (4,397 ms, was 4,179), because the page itself is 4 kB larger.
- **A first visit on a fast computer** is about two seconds longer, once, unless it is skipped.
- Layout shift stayed at 0. A first visit downloads about 20 kB more.

## 6. Android splash (Phase 4)

### Timeline

| Time                       | What happens                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Before the app's code runs | Android shows its own picture: the logo on its white tile, cream background (dark: the website's dark background) |
| 0 ms                       | The app draws the same logo in the same place and size, then the native picture goes                              |
| 120–920 ms                 | The logo grows from 92% to 100% and rises 28 dp; peach and lavender light fades in                                |
| 520–1,020 ms               | The name "EduConnect" fades in below it                                                                           |
| 1,500–1,750 ms             | The splash fades out over the real first screen                                                                   |

### When it plays

| Situation                          | Result                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------- |
| App started from nothing           | Full splash, once                                                               |
| App still open in the background   | Nothing                                                                         |
| Window closed, app still in memory | The still logo while the session is checked, about 0.3 s                        |
| Reduced motion                     | The logo stays where it is and the name appears below it, about 1 s in all      |
| Tap                                | Ends it as soon as the app is ready; the tap does not press anything underneath |

### Honest loading and error states

| Situation                                                             | What the person sees                                                                                    |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Server slow                                                           | From 2 s "Checking your session…", from 6 s also "The server may be waking up. This can take a minute." |
| Server silent (20 s), no internet, or a Wi-Fi sign-in page in the way | "We can't reach EduConnect. You are still signed in, but the server did not answer." with **Try again** |
| Session ended                                                         | The welcome screen with "You were signed out. Please sign in again.", as before                         |
| Account refused                                                       | The welcome screen, as before                                                                           |

**One change in behaviour:** until now a signed-in person without a connection landed on the welcome
screen as if they were signed out. The session was kept, but nothing said so. Now the splash says it
and offers to try again. Which sessions are accepted has not changed: the server still decides.

### How it works

| File in `mobile/`           | What it does                                                          |
| --------------------------- | --------------------------------------------------------------------- |
| `app.config.ts`             | The native picture, through Expo's free `expo-splash-screen`          |
| `assets/splash-logo.png`    | The logo on its white tile, 187 kB; used by both halves               |
| `assets/splash-glow.png`    | One soft light, 10 kB; the app colours it                             |
| `src/components/Splash.tsx` | The animation, with React Native's own `Animated`                     |
| `src/lib/splash.ts`         | The rules and timings, tested in `splash.test.ts`                     |
| `src/lib/auth.tsx`          | Says whether the start is being checked, settled or without an answer |

- The session check starts at the first moment, as before. The splash waits for it, never the other
  way round, and makes no request of its own.
- The splash follows the phone's light or dark setting, like the native picture. The app behind it
  follows the choice made in its own settings.
- The old, unused `assets/splash-icon.png` is still there.

### Checked, and not checked

- **Checked:** the real splash and start-up code in a browser preview, in every situation above, with
  a played server; the generated Android files (72 dp of the 96 dp that Android's round cut-out
  leaves visible); the JavaScript bundle for Android; types, lint and unit tests.
- **Not checked:** a real phone. The hand-over from the native picture, the start on a slow phone and
  the status bar can only be judged in a release build. No phone was connected and no emulator is
  installed.
- **Phones get this only through a new APK** (version code 3). The user is asked before that build
  starts.

## 7. Sign-in and registration (Phase 5)

### What moves

| Moment                      | Motion                                                                                                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------- |
| First sign-in screen        | Logo and card, heading, then the three role cards 60 ms apart; each icon scales in. Settled after 460 ms |
| After the opening animation | The same, starting when the big logo leaves, so it is not played unseen behind it                        |
| Pointing at a role card     | Softer shadow and 2 px up                                                                                |
| Choosing a role             | The chosen card turns lavender and fades for 150 ms, while logo and card move to their new place         |
| Login, registration, reset  | Heading, form and the links below arrive in order                                                        |
| Next step of a registration | The new step arrives, and its part of the progress bar fills                                             |
| Field error, failed login   | The message fades in and rises 6 px. No shaking                                                          |
| Password strength           | The bars change colour smoothly                                                                          |
| Logged in, account created  | The button shows a tick and "Logged in" or "Account created" until the next page is there                |
| Reduced motion              | Everything only fades for 150 ms, together; nothing moves and nothing waits                              |

### How it works

- `AuthShell` gives every sign-in screen its entrance, so all of them behave alike. The logo and the
  panel beside the card arrive once per visit; after that only the card's content changes.
- Two new names in the motion system: `arrive` (a part that comes in order) and `settle` (its icon).
- The change between two screens uses the browser's own view transitions, through React Router. It
  is not a page load. The role stays in the address, so Back, Forward and a reload keep it. Browsers
  without view transitions show the new screen at once.
- **The tick delays nothing.** The dashboard is opened in the same moment, so on a fast connection
  the tick is hardly seen.
- While one screen changes into the next, about 0.2 s, the browser takes no clicks. That is why this
  step is short. The login field already has the focus, and typing works all the time.
- Rules, checks, requests and texts are as before, apart from the two button texts above.

### Checked

- **Speed:** a return visit is usable after 110 ms on cable and 1,719 ms on fast 4G with a slowed
  processor; the build before this phase needed 117 and 1,739 ms. A first visit with the opening
  animation is unchanged. No layout shift. The download grew by 0.7 kB, compressed.
- **Tests:** four new browser tests in `e2e/tests/signin.spec.ts` (role, Back, Forward and reload;
  failed and successful login; registration steps; reduced motion), and unit tests for `AuthShell`,
  the button's tick and the hand-over from the opening animation. The whole suite passes.
- **Looked at** in Edge, light and dark, phone and desktop, portal and staff site. **Not checked:**
  Safari, Firefox and a real phone.

### Found on the way

If someone types an incomplete email and then presses **Forgot password?**, the field's error line
appears at the moment of the press and moves the link away, so on lower windows (720 px and less,
or a small phone) the click misses and has to be repeated. The version before the animations does
the same. Fixed in Phase 7.

## 8. Dashboards and pages (Phase 6)

### What moves

| Moment                             | Motion                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| After signing in or a reload       | Menu, top bar and phone tab bar fade in                                                                     |
| First time a page is open          | Greeting first, then the page's parts one after the other, six at most. All of it within 650 ms             |
| Figures                            | The cards of a row settle one by one, half a step apart; readable from their first picture on (Phase 8)     |
| Charts, bars, the attendance ring  | Grow to their real value in 350 ms. The number beside them and the value for screen readers are there first |
| A card with its own request        | Its content fades in when the answer comes; it does not wait for the cards before it                        |
| Tables                             | Fade in as one block, never row by row                                                                      |
| Another page, Back and Forward     | The page fades in, 220 ms                                                                                   |
| A page that was open before        | Only that fade: nothing rises or grows again                                                                |
| EduConnect AI, first time          | One soft glow behind the icon, the welcome, then the suggested questions, within 700 ms                     |
| EduConnect AI, question and answer | The question and the new answer rise in; an older conversation opens as it is                               |
| Reduced motion                     | Fades of 150 ms on the parts, nothing moves, grows or waits                                                 |

| Role    | Pace                                                     |
| ------- | -------------------------------------------------------- |
| Student | 6 px and 60 ms between two parts                         |
| Parent  | 3 px and 60 ms: calm                                     |
| Teacher | 6 px and 40 ms: quick                                    |
| Admin   | 3 px and 40 ms: restrained, for college and super admins |

### How it works

- **One rule in the page frame** (`AppShell`): it remembers which pages have been open since signing
  in and marks a new one with `data-fresh`. Classes that start with `fresh:` play only there. The
  pages of two students count as the same page, so going through a class is quiet.
- The page fade starts no page again: typed text, focus and scroll position stay. It is a fade only,
  because a moving page would carry along the bars that stick to the edge of the screen.
- **Data is never held back.** Parts start when their data is there; the last one follows at
  most 0.3 s later. Numbers do not count up, so fees, marks and attendance are never wrong for a moment.
- New names in the motion system: `stagger` (now used), `figure`, `reveal-x`, `reveal-y`,
  `reveal-ring`, `glow` and `pace-calm`, `pace-quick`, `pace-plain`.
- The AI service, its rules, requests and texts are not touched. No request was added or changed.

### Different from the first plan

- The entrance also plays once on Attendance, Fees, Results, Events, Documents, My classes, Reports
  and Analytics, not only on the dashboards. The prompt asks for result cards, fee summaries and
  class lists, and the "first time only" rule keeps it quiet.
- Tables also fade in when a page is open again and shows a new table, for example after filtering.

### Checked

- **Speed**, signed-in student, fast 4G with a slowed processor, taken from pictures of the screen:
  greeting after 2,383 ms (before 2,388), figures after 2,894 ms (before 2,806, so 3% later; the
  limit is 5%). No added layout shift. The download grew by 0.9 kB, compressed.
- **Tests:** five new browser tests in `e2e/tests/motion.spec.ts` (each role: arrives once and within
  650 ms, comes back quietly with Back and Forward; reduced motion) and four unit tests for
  `AppShell`.
- **Looked at** in Edge: all four dashboards on a desktop, the parent dashboard on a phone in the dark
  theme, EduConnect AI with played answers, a slow server. **Not checked:** Safari, Firefox and a
  real phone.

## 9. Small interactions (Phase 7)

### What moves

| Part              | Motion                                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| Buttons           | The shadow deepens under the mouse, 98% while pressed; colour, shadow and the disabled look fade          |
| Cards             | 2 px lift and a deeper shadow, only on cards that are links; report cards and shortcuts now do it too     |
| Menu              | The lavender marker and the icon colour fade; a group opens and closes in 220 ms                          |
| Menu on phones    | The staff drawer slides in, and now out as well; "More" rises and fades out                               |
| Dialogs           | Fade and 97% → 100% in 220 ms; on phones a sheet from below. They fade out in 150 ms                      |
| Panels at the top | Notifications, account, college and search come down from their button in 220 ms, fade out in 150 ms      |
| Count badges      | Appear once when the count rises; quiet when something is read                                            |
| Read and unread   | The background and the icon colour fade                                                                   |
| Short messages    | Rise in, and now fade out in 150 ms                                                                       |
| Forms             | The focus border fades; errors under a field rise in, notices above a form fade in; spinner in the button |
| Reduced motion    | Nothing slides, lifts or shrinks; dialogs, panels and messages are gone at once                           |

Labels stay above their fields. Floating labels were allowed only "where appropriate"; ours are
always visible, which is easier to read and to use with a screen reader. Charts were done in Phase 6.

### Two older faults, fixed

- **Focus after a dialog.** In 35 staff dialogs, such as "Add course", the keyboard focus was lost
  on closing. The page took the dialog away while it was still open, so the browser had nothing to
  return from. `dialog.ts` now closes it first, and the focus is back on the button that opened it.
  When that button no longer exists, for example after deleting its row, there is nothing to return to.
- **The missed click.** After typing an incomplete email, a mouse click on **Forgot password?** missed
  (0 of 4 landed), because the error line appeared at the press and moved the link. The error now waits
  until the click has landed (4 of 4), also on **Log in**, on the reset page and on the account page.
  Leaving a field with the keyboard shows it at once, as before.

### How it works

- **A dialog closes at once.** The focus is back and the page takes clicks while the picture of the
  dialog still fades. A click in that moment is not lost.
- `DialogPresence` keeps a dialog for its fade where a page only has it while it is open. Each
  opening starts afresh, so what was typed for one student never shows up for the next.
- `PopoverPanel` is the one surface of every panel; `Popover`, the search and "More" use it.
- Nothing waits for a timer: things leave when their own animation is over, and at once in a browser
  that cannot animate them.
- No request, permission or text was changed.

### Checked

- **Tests:** four new browser tests in `e2e/tests/interactions.spec.ts` (focus and use of the page
  after a dialog, the phone menu, reduced motion, the missed click) and eleven unit tests in
  `presence.test.tsx`. The whole suite passes: 71 browser tests, 347 unit tests.
- **Speed:** the signed-in dashboard is as fast as after Phase 6. The first measurement showed 4.6%
  more than before Phase 6. Part of that was a measuring error, explained in section 10.
- **Size:** 0.9 kB more JavaScript and 0.3 kB more CSS than after Phase 6, compressed.
  All phases together: 1.7 of the 4 kB JavaScript and 1.3 of the 3 kB CSS in section 10.
- **Looked at** in Edge, slowed down ten times: dialogs, confirmation, messages, notifications, menu
  groups and buttons on a desktop, the drawer, sheets and "More" on a phone, light and dark.
  **Not checked:** Safari, Firefox and a real phone.

## 10. Limits and tests (Phases 8 and 9)

| Measure                      | Limit                                               | Measured in Phase 8                            |
| ---------------------------- | --------------------------------------------------- | ---------------------------------------------- |
| Extra code, compressed       | 4 kB JavaScript, 3 kB CSS                           | 2.0 kB and 1.4 kB                              |
| Logo picture                 | 60 kB, downloaded only when the intro plays         | 15 kB                                          |
| Return visit, fast 4G        | Within 5% of the build without animations           | 1,571 ms, was 1,523: 3% more                   |
| Signed-in dashboard, fast 4G | Within 5% of the build from before Phase 6          | 2,478 ms, was 2,402: 3% more                   |
| First visit, fast 4G         | Login usable within 2.8 s; immediately after a skip | 2,657 ms                                       |
| Layout shift from animations | 0                                                   | 0                                              |
| Animated properties          | Transform and opacity                               | Exceptions: attendance ring, bars, menu groups |
| Timers and listeners         | All removed when the intro ends or a page closes    | None left, see below                           |

The 4G rows slow the processor four times. "Return visit" has an empty browser cache.

### Performance (Phase 8)

- **Figures came late, and are now readable at once.** The cards with fees, marks and attendance
  started invisible. They now start at 70% strength and settle (`land`), about 55 ms sooner.
- **The 4.6% in section 9 was partly a measuring error.** The script counted a figure only once it
  stood at its final place, so moving figures counted late. Four new comparisons gave 1%, 3%, 4% and
  5%, on average 3% (76 ms). React draws equally often in both builds (7 times). Figures now show
  255 ms after their data, 231 ms before Phase 6.
- **Nothing keeps running.** All 85 menu pages of the four roles were opened: no animation is left a
  second later. In three quiet seconds the student and admin home pages, EduConnect AI and a staff list start no timer and no
  animation frame, so they cost no battery.
- **Nothing piles up.** After 20 rounds through five student pages, and 35 rounds of dialog, menu
  group and notifications, listeners and page elements are the same in number as after the first few.
- **Smooth on a slow processor.** Panels, menu groups, the drawer and "More" miss at most one or two
  pictures. The first opening of the long "Add student" form stops once for 118 ms while the form is
  built; later openings do not.
- **Layout shift.** Opening a menu group moves what is below it. That is its purpose, it follows a
  click, and the browser does not count it (0 after four real clicks). What is left, up to 0.04, comes
  from content that arrives with its data, and was the same before Phase 6: 0.040 for the teacher
  dashboard on a phone then, 0.037 now.

### Accessibility (Phase 8)

Checked by script on 28 pages of the four roles, half of them on a phone screen, in both themes: every
stop of the Tab key, names, headings, contrast, and what is hidden. Fixed:

| Found                                                                           | Now                                                                                  |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| On phones the tab bar covered the link that had the focus, on 2 pages           | The page scrolls it clear of both bars                                               |
| In Windows high contrast mode a field did not show the focus                    | It has an outline                                                                    |
| Every page had the same title, and a screen reader said nothing when one opened | "Fees · EduConnect" in the tab, and "Fees page" is said aloud. Never a person's name |
| Portal: a session that ran out led to the role choice without a word            | The reason is shown there, as it already was on the login form                       |
| A page that could not be fetched said only "Something went wrong"               | It names the connection or an update as the cause, with **Reload page**              |

- **Contrast:** no text below 4.5 : 1 (large text 3 : 1) in either theme. Text on gradients cannot be
  measured this way and was left out.
- **Reduced motion:** on all 85 pages only fades of 150 ms, and the 220 ms fade of a new page. The
  spinner fades slowly instead of turning. Nothing flashes.
- **Failures:** no answer from the server, wrong password, a session that ran out, a lost connection, a
  dashboard without data and app code that does not arrive are each explained, with a way to try
  again. No animation covers them, and success is shown only after the server has confirmed it.

**Tests:** new files `accessibility.spec.ts` (3) and `failures.spec.ts` (5), one more test in
`motion.spec.ts`, and two unit tests. The whole suite passes: 80 browser tests, 349 unit tests.

**Not checked:** a real screen reader, Safari, Firefox and a real phone.

### Limits explained and tests for Phase 9

A 320 px wide copy of the logo is 52 kB as WebP, so the picture limit is realistic.

**Automated tests:** a new Playwright file for the intro (first visit, return, signed in, direct
link, skip by mouse and keyboard, reduced motion, dark theme, slow server, dead server, failed code,
back and forward). The 50 older browser tests start with the intro marked as seen, so they keep
testing the pages. All unit tests, type checks and builds are run again.

**Checked by looking at it:** every role in light and dark, on 390, 768 and 1280 px screens.

**Needs the user's phone:** Android cold and warm start, and a mobile browser on a real device.
Safari and Firefox are not installed here. In Phase 9 the user chose not to download Playwright's free
copies of those engines, so both stay untested.

## 11. Questions for the user

| #   | Question                                        | Answer or recommendation                                                             | Needed for |
| --- | ----------------------------------------------- | ------------------------------------------------------------------------------------ | ---------- |
| 1   | Which logo does the intro show?                 | **Decided:** the navy and gold logo. The orange cap tile stays as the small mark     | Done       |
| 2   | Use "Connecting Students, Parents & Teachers"?  | **Decided:** left out                                                                | Done       |
| 3   | How should the splash fit the maroon phone app? | **Decided:** cream background with the logo; the app itself stays maroon             | Done       |
| 4   | Role subtitles on the phone splash?             | **Decided:** left out. With one app the role is unknown until the server answers     | Done       |
| 5   | Build a new APK (free EAS build)?               | Yes, together with any other phone changes. The user is asked again before it starts | Any time   |

## 12. What does not change

Sign-in, sessions, routes, API calls, permissions, EduConnect AI, the database and the backend. No
paid service and no new web package. Nothing is committed, pushed, deployed or built for phones
without the user's approval.
