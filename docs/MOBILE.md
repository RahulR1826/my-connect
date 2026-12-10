# MY CONNECT mobile app (Phase 9)

A Flutter app for employees, team leaders and admins in the field: the day's work, leads, follow-ups, calls
and call outcomes. It is a client of the same MY CONNECT server and API as the web app, so the server
applies the same branch, team and own-lead scope, the same rules and the same audit log. The app holds no
business logic that the server does not also check.

Source: `mobile/` (Dart code in `mobile/lib`).

## What works in the app

| Area | What the app does |
|---|---|
| Sign in | Server address, email and password. The session token is kept in Android Keystore or iOS Keychain (`flutter_secure_storage`), and deleted on sign-out, on a 401 or when the server changes. The app only talks to `https://` servers; plain `http://` is allowed only for local or LAN addresses in debug builds. |
| My day | Today's calls, talk time, overdue follow-ups, QA average, and a "Call next" list (overdue first, then today). |
| Leads | Search, status filters, paging. Lead page: call, change status, "Stop calls" (adds the number to the Do Not Call list), consent state, the Phase 7 next-best-action suggestion (accept or override), schedule a follow-up, add a note, and the timeline. |
| Follow-ups | Overdue, today, upcoming, done. Mark done (with an outcome) or move to a new time. |
| Calls | History (outgoing and incoming) and a call page with the saved outcome plus the AI summary and QA feedback. Transcripts and recordings are not shown on the phone; they stay in the web app for administrators. |
| Calling | With **Exotel** as the provider: "Call" asks the server to dial (`POST /api/calls/dial`). The employee's own mobile rings first, then the customer, who sees the central number. The call screen shows the state live over Socket.IO and can end the call. Incoming calls routed to the employee show on screen while the app is open. |
| Call outcome (Rule 8) | When a call ends, the outcome form opens full-screen and cannot be dismissed until it is saved. The server enforces the same thing: no new call while an outcome is owed. The Phase 6 AI wrap-up suggestion is shown when available, as advice only. |
| Availability | Available, on break or offline, from the top bar. |
| Push notifications | Optional; see below. |

## Honest limits

- **Simulator mode cannot call from the phone.** The built-in simulator plays audio in the browser (WebRTC), so
  the app says so and leaves calling to the web app. Leads, follow-ups and outcomes all work in the app in
  simulator mode. Live calling needs Exotel configured by the Super Admin and the employee's mobile number in
  their profile.
- **Calls are ordinary phone calls.** With Exotel the audio goes over the mobile network, not through the app,
  so the app does not record or listen to the call; Exotel records it as configured on the server.
- **Push is off unless you set it up** (a Firebase project of your own). Without it the app gets live updates
  only while it is open.
- **Android notification channels** are not created by the app yet, so Android files notifications under its
  default channel.
- **iOS** builds need a Mac with Xcode, and push on iOS needs an APNs key in Firebase. Only Android has been
  built here.

## Server side

Nothing extra is needed for the app itself: the existing API, plus:

- `POST /api/auth/login` returns a bearer token; every API call and the Socket.IO connection accept it
  (`Authorization: Bearer …`, and `auth: { token }` on the socket).
- The app's socket connects with `client: 'mobile'`. It only receives events. It is not counted as an agent's
  softphone, and closing the app does not set the person offline.
- `POST /api/auth/me/devices` `{ token, platform, appVersion }` registers the phone for push, and
  `DELETE /api/auth/me/devices/:token` removes it. A device belongs to the session that registered it, so
  signing out, an expired session or a deactivated account stops pushes to that phone.

### Push notifications (optional)

The server sends through Firebase Cloud Messaging HTTP v1. It signs its own OAuth token with Node's crypto,
so no Firebase SDK is installed on the server.

1. Create a Firebase project and add an Android app with package name `com.teamatmen.myconnect_mobile`.
2. Server: create a service-account key (Project settings → Service accounts → Generate new private key).
   Save it outside git, then set `FCM_SERVICE_ACCOUNT_FILE=/path/to/file.json`. `fcm-service-account*.json` is
   git-ignored. Alternatively, set `FCM_SERVICE_ACCOUNT_JSON` to the JSON in one line.
3. App: build with the Firebase values of the Android app (Project settings → General). No
   `google-services.json` is needed:
   ```
   flutter build apk --release --dart-define=API_BASE_URL=https://your-server --dart-define=FCM_PROJECT_ID=... --dart-define=FCM_APP_ID=... --dart-define=FCM_API_KEY=... --dart-define=FCM_SENDER_ID=...
   ```

**What is sent:** incoming call, outcome owed, new leads assigned (count only), and follow-up due (once per
follow-up; not for Do Not Call leads). Notifications carry ids only. They never contain a customer's name,
phone number or anything said on a call. Tapping one opens the item through the signed-in API.

## Build

Tools on this machine (installed in Phase 9): Flutter 3.50.2 in `D:\dev\flutter`, the Android SDK in
`D:\dev\android` (`ANDROID_HOME`), and JDK 17. `sdkmanager` is deprecated; SDK packages are installed with
Google's newer `android` tool, for example:

```
D:\dev\android\cmdline-tools\latest\bin\android.exe --sdk=D:\dev\android sdk install platform-tools platforms/android-36 build-tools/36.0.0 ndk/28.2.13676358
```

Flutter 3.50 needs Android platform 36, build-tools 36 and NDK 28.2.13676358. On the first build, Gradle also
fetched platform 35 and CMake 3.22.1 by itself. To keep the C: drive free, set `GRADLE_USER_HOME=D:\dev\gradle`
and `PUB_CACHE=D:\dev\pub-cache` before building.

```
cd mobile
flutter pub get
flutter analyze
flutter test
flutter build apk --debug --dart-define=API_BASE_URL=https://your-server
```

The APK is written to `mobile/build/app/outputs/flutter-apk/`. To try the app against a server running on your
PC, use a debug build with your PC's LAN address (for example `http://192.168.1.20:5000`). An Android emulator
reaches the PC's localhost as `http://10.0.2.2:5000`.

A release build must be signed with your own upload key before you distribute it. Until a signing config is
added, the release build is signed with the debug key and is suitable only for testing.
