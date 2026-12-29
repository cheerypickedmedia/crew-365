# Crew 365

365 days of push-ups, squats or both, with friends who notice when you skip.

**Try it: https://crew-365.royncheeri.workers.dev**

Made for Hevy Labs. It's an independent companion app: Hevy doesn't run it or endorse it.

![Your crew sees who's done today](entry/1-your-crew.png)
![365 days of push-ups, squats or both](entry/2-365-days.png)
![Finish here, and it's on your Hevy profile](entry/3-with-hevy.png)

The screenshots show a sample group.

## Get started

1. Open the link, tap **Take on the 365**, and enter your name and a group name. No password or email needed.
2. Tap **Invite** and send the link to your friends. Groups hold up to 12 people.
3. If you use Hevy, tap **Connect Hevy** on the Group page or in Settings. Hevy Pro isn't needed. Until Hevy has approved the app, it can connect at most 10 Hevy accounts.
4. Each day, tick off your reps.

To leave for good, **End my challenge and delete my data** in Settings deletes everything the live app holds about you. See the [privacy page](https://crew-365.royncheeri.workers.dev/privacy), which also has the address for questions and problems.

## How it uses the Hevy API

| | |
|---|---|
| Sign-in | OAuth, with two permissions: `modify-workout` and `read-exercise` |
| Writes | One workout for a finished day, which can be private. If switched on, a picture of the 365 dots on it |
| Reads | Workouts since day 1, to avoid adding the same reps twice, and Hevy's ids for the two exercises |
| Webhook | `workout.created`, with its signature checked |
| Keeps | For workouts with push-ups or squats: the id, times and rep counts. Access keys are stored encrypted |
| Shares | Nothing read from Hevy. The group sees only what people log in Crew 365 |

Hevy data isn't used for AI, statistics or advertising.

## How it works

- Activate push-ups, squats or both, on **The Climb** (50, then one more every day) or **Steady** (the same number every day).
- Everyone in a group does the same challenge. Only the person who started the group and the administrators they add can change the exercises, the number a day and the level, under Challenge, and the group's name. Changes count from that day, and earlier days stay as they were. Only the starter can add or remove administrators, under Settings. If the starter leaves, an administrator takes over, or else whoever has been in the group longest.
- The level decides what a missed day does.
  - **Easy** (the default): the day is marked, nothing resets, and it can be filled in later.
  - **Medium**: your own streak starts again.
  - **Hard**: if anyone misses, the whole group's streak starts again.
- On every level, yesterday can still be logged today.
- All it takes to start is a name. People stay signed in on that browser, and in the app they add to their Home Screen from it. An optional private link, under Settings, opens someone's challenge on another phone.
- Reps are logged in Crew 365 and count at once. Tapping the tick next to an exercise fills in the rest of today's reps, and tapping it again takes them back. On Easy, older days can be filled in too. A mistake can be removed on the same screen.

With Hevy connected:

- Reps logged here are copied to that person's own Hevy account as a workout, as soon as the day's last exercise is ticked. With one still to do, a tick waits up to about 15 minutes so that both share one workout. If Hevy is down, the copy is sent later, and only once. Hevy needs a start and end time, so the length is a guess of 3 seconds a rep.
- The app never adds or changes Hevy routines.
- Copies show on the person's Hevy profile, but weren't in Hevy's home feed when checked on 29 December 2026. Workouts saved in Hevy itself were.
- Only the person ticks off their day, in Crew 365. Nothing done in Hevy counts by itself. Someone who does the reps in Hevy and then ticks them off here doesn't get a second workout in Hevy.
- Disconnecting changes nothing about the reps logged here.

## Run it on your computer

You need Node 22.18 or newer. There is nothing to install.

```bash
npm run demo
```

Open http://localhost:8365/in#demo-sam to be Sam, who uses Hevy, or http://localhost:8365/in#demo-leo to be Leo, who doesn't. The demo uses a stand-in for Hevy and a sample group on day 28, and forgets everything when it stops. To see joining, open http://localhost:8365/join/morning-crew in a private window.

```bash
npm test
```

## Put it online

To run it without Hevy, skip steps 1 and 4 and leave out the two Hevy secrets. These steps use Cloudflare, and its free Workers plan is enough to start with. What matters most on that plan (limits read on 29 December 2026):

- **Processing time, 10 ms each time the app answers.** Opening a full group of 12 took about 1 ms on day 28 and 4 ms on day 365, measured on a computer. Cloudflare's own times are higher: 3 to 9 ms for a group of 2 on day 1, and up to 15 ms for joining, all of which went through (29 December 2026). Look at them again as groups and the year grow. The optional picture for Hevy took 7 to 17 ms, so it may sometimes be left out. The reps are saved either way.
- **5 million database rows read a day.** Opening a full group reads a few hundred rows at first and about 4,400 by day 365. An open screen refreshes every 20 seconds, so many groups late in the year could reach this. The app then stops working until midnight UTC, unless you move to the paid plan.

1. Ask Hevy to approve sharing progress inside a group. Their developer terms require this before real groups use it.
2. Create the database, then copy its id into `wrangler.toml`: `npx wrangler@4 d1 create crew-365`
3. Put your public address in `wrangler.toml` as `ORIGIN`, with no slash at the end.
4. Create the app at https://developers.hevy.com/apps
   - Redirect address: `ORIGIN/auth/callback`
   - Webhook address: `ORIGIN/hevy-webhook`
   - Permissions: modify workouts (this includes reading them, and is needed for the optional picture), read exercises
5. Run `npm run keys`. It saves the app's own keys to `.env`.
6. Add the keys. `npx wrangler@4 deploy --secrets-file .env` publishes the app and sends the three from `.env` in one go. For the Hevy ones, or to add them one at a time, Wrangler asks for the value, so it never lands in a file you share: `npx wrangler@4 secret put NAME` for `HEVY_CLIENT_ID`, `HEVY_CLIENT_SECRET`, `SECRET`, `VAPID_PUBLIC` and `VAPID_PRIVATE`. Take the last three from `.env`, and leave off the quotes around `VAPID_PRIVATE`.
7. Create the tables: `npx wrangler@4 d1 migrations apply crew-365 --remote`
8. Put your name and contact address in `public/privacy.html`.
9. `npm run deploy`

Never change `SECRET` once people have joined: it unlocks their Hevy connections.

### Check with a real Hevy account before inviting anyone

- The two exercises are found. The app looks for "Push Up" and "Squat (Bodyweight)".
- Reps saved from Crew 365 appear in the Hevy app as a workout, and only once.
- "Open Hevy" opens the app on iPhone and Android.
- Doing the reps in Hevy leaves the boxes here empty, and ticking them then adds no second workout.
- Disconnecting in Hevy is noticed here within a day.
- A notification arrives on a phone.
- On iPhone, the app added to the Home Screen opens signed in. This relies on iOS keeping the part after # in the manifest's `start_url`.

### Run it on this computer against the real Hevy

Copy `.env.example` to `.env`, fill in the Hevy values from an app whose redirect address is `http://localhost:8365/auth/callback` (or leave them empty to run without Hevy), run `npm run keys`, then `npm start`. Hevy can't reach your computer, so new workouts appear when you open or return to the page.

## Where things are

| | |
|---|---|
| `src/rules.ts` | The challenge and the group streak |
| `src/sync.ts` | Workouts in and out, the 15-minute timer |
| `src/app.ts` | Sign-in and everything the website asks for |
| `src/hevy.ts` | Talking to Hevy |
| `public/` | The website |
| `dev/` | Running it locally, and the stand-in for Hevy |

Built with Claude. The two exercise pictures were made with Canva's AI. Figtree is used under the SIL Open Font License (`public/fonts/LICENSE.txt`).
