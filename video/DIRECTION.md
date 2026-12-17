# MY CONNECT: 3:00 submission film (direction v1, for review)

**Problem statement:** CS-03, Enterprise Telecalling ERP & CRM Platform (OK BOZ). The official text in
[`docs/PROBLEM_STATEMENT.md`](../docs/PROBLEM_STATEMENT.md) is the authority. Every claim in this film must be true of the build.

**Audience:** the Innovex CS-03 jury. They score the working application, the main workflows, the architecture, the technologies, security and scalability.

**Format:** 1920×1080 at 60 fps, 3:00.0 (a 4K master is possible). English voice-over, kinetic type for key words only (never subtitles), music on a 120 BPM grid.

**Narration script:** [`VOICEOVER_SCRIPT.md`](VOICEOVER_SCRIPT.md).

---

## 1. Idea

> **Logline:** A customer calls a branch and nobody answers. MY CONNECT makes sure that never goes unnoticed again: every call reaches the right person, is recorded, ends with an outcome and lands in the CRM.

**Theme: "Every call, accounted for."** The film follows **one call** from the moment it rings to the moment it is saved in the CRM. It then shows everything around that call: who sets it up, who may hear it, who sees the numbers, and the AI that picks up when nobody can.

**Tone:** a product film with a commercial opening and close. The middle is the real product, demonstrated, not described. It should be confident and specific, with no hype words ("revolutionary", "seamless", "next-gen").

**Central image: the call as a line of light.** One indigo line with an amber spark at its head, matching the app's own switchboard and map flights. It leaves the customer's phone, enters the central number, travels across the map, rings the employee, and at the end of the call folds into the CRM timeline. The same line threads every section, so a 3-minute film still reads as one story.

## 2. Characters (animated, drawn in code)

Flat, geometric figures built from simple shapes in the film's palette. No faces with expressions to animate, just posture, gesture and a light on each phone. They stay consistent in every scene.

| Character | Who | Look |
|---|---|---|
| **The customer** | Ishita Murthy, a real demo lead (Saraswathi Jewellers, Chengalpattu), so the animation matches the real screens | A figure with a phone; a warm amber call light |
| **The employee** | Priya, Chennai HQ sales, extension 1009 (the real demo account) | A figure at a desk with a laptop and a phone; an indigo headset light |
| **ARIA** | The AI voice agent | A glowing orb with a live waveform ring, never a human face, so nobody mistakes it for a person |
| **The admins** | Super Admin, Branch Admin, Team Leader | Shown as role badges on the screens, not as figures, to keep the cast small |

## 3. Visual identity

The film uses **MY CONNECT's own design tokens** (from `frontend/src/mc/styles.css`), so the animation and the real screens look like one product.

| Name | Hex | Use |
|---|---|---|
| Ink | `#121a33` | Type on light scenes; the night base for 3D scenes |
| Surface | `#f3f5f9` | Light scenes, paper-like backgrounds |
| Line indigo | `#3949d6` | The call line, the one action colour |
| Signal amber | `#f0a30a` | The spark at the head of a call, ringing state |
| Good green | `#0d8a5e` | Saved, answered, outcome stored |
| Danger red | `#c3303d` | Missed calls (problem act only) |
| Night navy | `#0c1122` / `#131a2e` | The night console scenes |

**Type:** Schibsted Grotesk (the app's display face) for every on-screen word. Numbers set in tabular figures. Sentence case.

**Screens:** real captures, shown on 3D devices (a laptop for the web app, a phone for the Flutter app) with slow camera moves, focus pulls onto the element that matters, and a smooth drawn cursor. Never a flat full-screen recording for more than 3 seconds.

**Restraint:** one memorable effect per section (listed in the shot list). Everything else stays quiet.

## 4. Structure on the 120 BPM grid (1 bar = 2 s, 90 bars)

```
0:00 HOOK ─ 0:10 PROBLEM ─ 0:25 REVEAL ─ 0:35 SETUP ─ 0:55 THE CALL ─────── 1:40 CONTROL ─ 2:00 REPORTS ─ 2:15 ARIA ─ 2:35 BUILT ─ 2:52 CLOSE ─ 3:00
 bars 1–5   6–12         13–17        18–27       28–50                 51–60         61–67         68–77      78–86      87–90
 quiet      tension      DROP         steady      full energy           half-time     lift          new colour  steady     final hit
```

Energy: a lone ringtone, then tension, then **near-silence at 0:24.5**, then the **drop at 0:25** on the reveal. Full energy through the call, a half-time dip for control and security (gravity), a lift into reports and ARIA, steady under the architecture, and one last hit on the title.

## 5. Shot list

**Source key:** **CAP** = scripted capture of the real web app. **PHONE** = your Flutter recording. **ANIM** = drawn in code. **3D** = three.js scene.

### Act 1: Hook (0:00–0:10)

| TC | Picture | Source | Sound |
|---|---|---|---|
| 0:00–0:05 | Night. An empty branch office in 3D: desks, chairs, a phone on a desk lighting up amber. The camera pushes in slowly. Ishita appears in a small inset, phone to ear. | 3D + ANIM | A ringtone, alone. Room tone. |
| 0:05–0:10 | Nobody comes. The ringing stops. The light dies. **"Missed."** slams in, then **"Again."** A counter of missed calls rolls up beside it. | 3D + type | The ring cuts off. Silence, then a low hit on "Again." |

### Act 2: The problem (0:10–0:25)

| TC | Picture | Source | Sound |
|---|---|---|---|
| 0:10–0:17 | Pull back to a map of three branches (Chennai, Bengaluru, Coimbatore). Each branch has its own phone numbers, its own spreadsheet, its own tool, drawn as separate floating cards that never connect. | ANIM | A pulse enters. |
| 0:17–0:24 | Ishita's call bounces between branches. Leads in a spreadsheet grey out ("cold"). A recording icon sits on a personal phone, outside the company. Head office at the centre is dark. Type, from the problem statement: **"Separate systems. No central control."** | ANIM | A riser builds. |
| 0:24–0:25 | Everything freezes and drains of colour. | ANIM | Near-silence. |

### Act 3: The reveal (0:25–0:35)

| TC | Picture | Source | Sound |
|---|---|---|---|
| 0:25–0:30 | **The drop.** The indigo call line rips across the frame and writes **MY CONNECT**. Behind it the 3D switchboard from the landing page assembles. | 3D (switchboard rebuilt from the landing page's own markup and CSS) | Drop: full drums. |
| 0:30–0:35 | The two central numbers appear as two lit ports on the switchboard: **+91 44 4000 1000 · incoming** and **+91 44 4000 2000 · outgoing**. Lines run from both into all three branches. One badge: **One provider account.** | 3D + type | A hit on each number. |

### Act 4: Setup by role (0:35–0:55)

| TC | Picture | Source | Sound |
|---|---|---|---|
| 0:35–0:38 | The sign-in page. A wrong password: the field shakes. The right one: in. | CAP (sign-in, the real shake) | A soft error tick, then a confirm. |
| 0:38–0:41 | **Four dashboards** flip past like cards: Super Admin, Branch Admin (Chennai), Team Leader, Employee (Priya). Each one shows its role badge. | CAP ×4 (`superadmin`, `chennai.admin`, `chennai.tl`, `priya`) | Four quick flips on the beat. |
| 0:41–0:45 | Super Admin: the Branches page, then **Central telephony**: provider, the two numbers, webhook health. Type: **"Only the Super Admin."** | CAP | |
| 0:45–0:49 | Branch Admin, Chennai: add an employee. On save, the **extension is generated** and the camera punches in on it. | CAP (People) | A click as the extension appears. |
| 0:49–0:55 | Lead import: drop a CSV, dry run, import. Then assign: the leads fan out to people (round robin). One lead is handed to someone else: reassigned. | CAP (Import leads, Leads) | Paper flutter as rows land. |

### Act 5: The call (0:55–1:40)

This is the centre of the film and the longest section.

| TC | Picture | Source | Sound |
|---|---|---|---|
| 0:55–1:01 | Ishita dials **4000 1000**. The amber spark leaves the phone, enters the incoming port of the switchboard, and the routing order lights up step by step: **extension → lead owner → free colleague**. "Lead owner" lights: Priya. | ANIM + 3D | Dial tone, routing ticks. |
| 1:01–1:06 | **The memorable shot.** The call flies across the real **3D branch map** and lands on Chennai HQ with a ripple. Cut to Priya's laptop ringing, then her phone ringing. | CAP (dashboard map, real flight) + PHONE (incoming call on the Flutter app, over Exotel) | Ring. |
| 1:06–1:15 | Split screen. Left: Ishita and Priya animated, talking, with waveforms. Right: the real call screen with the timer running and a red **recording** dot. Type: **"Recorded automatically."** | ANIM + CAP | Muffled conversation under the music, two waveforms. |
| 1:15–1:24 | Hang up. The **outcome form opens by itself**. The camera pushes in: the form cannot be dismissed. Priya picks an outcome, writes a note, sets a follow-up date. | CAP (disposition form) + PHONE (same form on mobile, if recorded) | A click on each field. |
| 1:24–1:30 | Save. The success check draws in. The call line folds into the lead's **timeline**: call, outcome, status change, follow-up, one entry each. | CAP (lead detail timeline) | A confirm chime; this is the film's peak "saved" moment. |
| 1:30–1:36 | **Outgoing.** Priya taps call on an assigned lead. The line leaves through the **outgoing** port. On the customer handset the caller shows **+91 44 4000 2000**. Type: **"Never a personal number."** | CAP (lead "Call" + customer phone page) | |
| 1:36–1:40 | **Transfer.** Mid-call, Priya transfers to a colleague; the line hops desks. | CAP (simulator transfer) | A whoosh on the hop. |

### Act 6: Control and security (1:40–2:00), half-time

| TC | Picture | Source | Sound |
|---|---|---|---|
| 1:40–1:46 | Priya's menu beside the Branch Admin's menu. Hers has **no Recordings item**; the camera traces the gap. Type: **"Employees never hear recordings."** | CAP ×2 | Half-time drums. |
| 1:46–1:51 | The Branch Admin opens the **recordings vault** and plays Ishita's call. Then the **audit log**: the play is recorded with who and when. | CAP (Recordings, Audit) | The recording plays for one second. |
| 1:51–1:55 | **Branch isolation.** The Chennai admin's lead list holds Chennai only; a Bengaluru lead link returns "not found". Type: **"Each branch sees only its own."** | CAP | |
| 1:55–2:00 | Team Leader: the live team board (who is available, ringing, on a call), pending follow-ups, conversions. | CAP (Team Leader dashboard, Follow-ups) | |

### Act 7: Reports (2:00–2:15)

| TC | Picture | Source | Sound |
|---|---|---|---|
| 2:00–2:08 | Reports: branch-wise and employee-wise; **answered / missed / failed**; duration; conversions; follow-up productivity. Numbers roll on the app's own odometer. | CAP (Reports) | Ticks as the numbers land. |
| 2:08–2:15 | Export: three buttons, **Excel, CSV, PDF**; three files fly out and stack. Then the **night console** flips on: the same dashboard in its dark theme. | CAP + ANIM | Three hits; a whoosh into the night theme. |

### Act 8: Beyond the brief: ARIA (2:15–2:35)

An honesty rule applies to this act; see §6.

| TC | Picture | Source | Sound |
|---|---|---|---|
| 2:15–2:23 | **Overflow.** Ishita calls again; Priya is busy, and the routing order lights and fails one step at a time; the last step lights: **ARIA**. The orb wakes, its waveform speaking; ARIA books a call-back and offers a human. Small tag in the corner: **"Illustration."** | ANIM + 3D | A new colour in the score: a soft synth pad. |
| 2:23–2:29 | **Campaigns.** The real campaign screen: an admin types the description (business, product, goal, calling hours), uploads contacts, sees the **calling window, the kill switch and Do Not Call** checks. | CAP (AI campaigns page, Super Admin) | Typing. |
| 2:29–2:35 | The orb splits into a few calls going out to leads; outcomes drop into the CRM. Then the real **call review**: a transcript, a summary and a quality score on a recorded call. | ANIM + CAP (Quality) | |

### Act 9: How it is built (2:35–2:52)

| TC | Picture | Source | Sound |
|---|---|---|---|
| 2:35–2:43 | The architecture draws itself on the night navy background, from `docs/ARCHITECTURE.md`: web app and Flutter app → Node/Express API → MySQL 8, Redis, S3-compatible storage; Socket.IO for live calls; Exotel webhooks in. Each block names its technology. | ANIM | Steady. |
| 2:43–2:52 | Four security and scale statements, one per bar: **Role-based access · Branch isolation on every query · Private, encrypted recordings · Full audit trail.** Then: **"Add a branch, not a phone number."** | Type | One hit per statement. |

### Act 10: Close (2:52–3:00)

| TC | Picture | Source | Sound |
|---|---|---|---|
| 2:52–2:57 | The call line returns, closes into a circle around **MY CONNECT**. Tagline: **"Every call, accounted for."** | 3D + type | The last hit, decaying. |
| 2:57–3:00 | Live link **myconnect-cnvl.onrender.com** with a QR code. Team ATMEN · Innovex CS-03 · OK BOZ. | Type | Tail. |

## 6. Honesty rules (the film must not overclaim)

1. **ARIA has not run on a live phone line** (README, "Honest limits"). Every animated ARIA conversation carries the **"Illustration"** tag. Only ARIA's real screens (campaign setup, settings) are shown as captures.
2. **The mobile app rings only on real Exotel calls.** The phone-ringing and mobile shots come **only from your phone recording** of a real Exotel call. If that footage is missing, the shot shows the laptop only.
3. **Transfers work in simulator mode only.** The transfer shot is captured from the simulator, and the narration does not say it works on live lines.
4. **Push notifications need a Firebase project.** The narration says the phone "rings"; it does not claim push notifications unless your recording shows one.
5. **The stack is named as built:** Node/Express (the problem statement's suggested MERN stack), not Laravel. Hosting is "cloud" (Render and Aiven), never "AWS".
6. **Demo data only.** Captures use the throwaway preview database with seeded demo data, never the live site or real customer numbers.

## 7. Requirement coverage

### The ten business rules

| # | Rule | Shown at |
|---|---|---|
| 1 | Only the Super Admin manages telephony | 0:41 Central telephony, "Only the Super Admin." |
| 2 | Only two central numbers | 0:30 the two ports, incoming and outgoing |
| 3 | No branch numbers or accounts | 0:30 lines from both numbers into every branch; "One provider account." |
| 4 | Individual login, unique extension | 0:35 sign-in; 0:45 extension generated |
| 5 | Automatic recording | 1:06 recording dot, "Recorded automatically." |
| 6 | Employees get no recordings | 1:40 the missing menu item |
| 7 | Recordings for authorised admins only | 1:46 the vault and the audit log entry |
| 8 | Disposition opens after the call | 1:15 the outcome form opens by itself |
| 9 | Call details and follow-ups in the CRM | 1:24 the timeline |
| 10 | Branch data isolated | 1:51 Chennai only, Bengaluru "not found" |

### Prototype checklist (Final Submission Expectations)

| Item | Shown at |
|---|---|
| Role-based app with separate dashboards | 0:38 four dashboards |
| Multi-branch and employee management | 0:41 Branches, 0:45 People |
| Lead assignment and CRM | 0:49 import and assign; 1:24 timeline |
| Centralised calling architecture | 0:25–0:35 switchboard; 0:55 routing |
| Employee calling interface | 1:06 call screen; 1:30 outgoing |
| Call history and disposition | 1:15 outcome form; 1:24 timeline |
| Follow-up tracking and reporting | 1:15 follow-up set; 1:55 follow-ups; 2:00 reports |
| Secure role-based access, branch isolation | 1:40–1:55 |
| Architecture, technologies, security, scalability | 2:35–2:52 |

### Modules

A (Super Admin) 0:41 · B (Branch Admin) 0:45–0:55 · C (Team Leader) 1:55 · D (Employee web and mobile) 1:01–1:40 · E (Telephony) 0:55–1:40 · F (CRM) 0:49, 1:24 · G (Reports) 2:00–2:15.

## 8. Production plan

1. **Script lock.** You approve this document and the narration script.
2. **Screen captures.** A scripted browser run per shot (as in the SMRITI `capture_app.mjs`) against the throwaway preview database, at 1600×900 and 1.5× pixel density. Every click is scripted, so retakes look identical. The cursor is drawn afterwards.
3. **Your phone recording.** Needed for 1:01 (an incoming Exotel call ringing on the Flutter app) and, if possible, 1:15 (the outcome form on mobile). Record in portrait, notifications muted, at the highest frame rate the phone offers.
4. **Animation.** The SMRITI engine (three.js, the GPU renderer, the post-processing pass), restyled with this palette and type: characters, switchboard, routing, map, architecture.
5. **Sound.** A MusicGen score at 120 BPM in sections (tension, drive, half-time, lift, finale), synthesised effects (ringtone, ticks, confirm chime), narration placed by timecode, and a final mix with the music ducked under the voice.
6. **Checks.**
   - Contact sheets of every shot, including the middle of every transition.
   - A spell-check of every on-screen string.
   - The rendered file has 10,800 frames (180 s × 60).
   - A frame at each timecode in §5 shows what the plan says.
   - A last pass against §6 and §7.
7. **Extras.**
   - A 20-second teaser following brag's rules (hook, three highlights, punchline, poster frame).
   - An uncut walkthrough of every page as a backup link.

## 9. Open questions

| # | Question | Default if no answer |
|---|---|---|
| 1 | Narrator: the Kokoro AI voice, or your own voice reading the script? | Kokoro `am_michael`, as in SMRITI; an Indian-English voice will be tried first |
| 2 | Is `LLM_API_KEY` set in your local `backend/.env` (needed for the real campaign and quality screens)? Don't paste it, just say yes or no. | Capture the campaign form empty and show quality scoring from seeded data |
| 3 | Is there a submission length limit? | 3:00 |
| 4 | Customer's name in the film | Ishita Murthy, the seeded demo lead the real call screens show |
