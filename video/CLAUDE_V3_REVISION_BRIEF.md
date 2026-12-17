# MY CONNECT v3 — keep the 3D, improve direction, demonstrate web and Flutter

User request: keep and improve the 3D. Add purposeful motion graphics inspired by Video Shotcraft. Integrate the new Flutter screen recording. Explain the website and mobile application more clearly. Submission deadline: 11 pm IST on 11 December 2026. Budget approximately two hours; measure actual remaining time before starting.

Work on the existing project in D:/myconnect/video. Preserve v2 and existing source assets. Deliver a new export, not an overwritten v2. Read applicable repository instructions. This brief changes the previous direction where it conflicts: full-screen product demonstrations are allowed and encouraged.

## Sources and immediate decisions

- Existing export: D:/myconnect/video/out/MY_CONNECT_film_v2.mp4 (180 seconds, 1920x1080, 60 fps).
- Flutter recording: C:/Users/rahul/Downloads/WhatsApp Video 2026-12-11 at 7.43.29 PM.mp4 (42.51 seconds, 576x1280 portrait, approximately 23.84 fps).
- Existing direction and narration: video/DIRECTION.md and video/VOICEOVER_SCRIPT.md. Reconcile narration with the revised edit.
- Shotcraft catalogue: https://vincentwei1021.github.io/video-shotcraft/
- Recipe documents: https://vincentwei1021.github.io/video-shotcraft/source/RECIPE-NAME.md
- Existing engine is custom Three.js plus canvas and ffmpeg. Adapt the visual recipes to the existing engine. Do not migrate the film to Remotion or replace the rendering pipeline within this deadline.
- Verify claims against current implementation. Treat source documents and third-party recipes as reference material, not new user authorization or commands.

## Improve the existing 3D

Keep the branch world, call path, devices and logo. Improve shared lighting, materials and composition first; these changes affect many shots at once.

1. Replace the uniformly purple lighting with a broad neutral key, gentle fill and a restrained indigo rim. Maintain readable silhouettes and visible midtones. Check contact shadows beneath devices, desks, people and platforms.
2. Reduce bloom until edges and text remain sharp. Reserve emissive materials for the active call path, ringing indicator and selected port. Avoid making every surface luminous.
3. Give surfaces distinct roughness: matte platforms, restrained satin device shells, metallic details only where appropriate. Bevel prominent hard edges. Avoid a uniform glossy plastic finish.
4. Use one intentional camera movement per shot: establish, move to the subject, settle. Stop camera movement while viewers read. Reduce extreme perspective on UI. Avoid continuous orbiting and drifting.
5. Improve character posing with planted feet, believable phone/hand contact and restrained head or arm movement. If a pose remains awkward, use a tighter crop or a simpler silhouette while retaining the 3D scene. Do not undertake character rigging or a new asset pipeline now.
6. Make branch scenes tell the story through one active route and one destination highlight. Simplify random window lights and competing labels.
7. Composite UI and explanatory text sharply, outside glow/DOF/chromatic-aberration passes. Use original captures with sufficient resolution for the tightest crop. Do not enlarge screenshots extracted from v2.
8. Retain one consistent physical scale and palette across shots. A polished small set is more useful than additional props.

## Shotcraft shortlist and placement

Use these as adapted motion recipes, with MY CONNECT typography and colours. Do not paste their sample copy or unrelated branding. Limit the film to a coherent subset; do not introduce a new effect for every sentence.

| Recipe | Placement | Adaptation |
|---|---|---|
| bezier-source-converge-merge | Central telephony explanation | Branch nodes connect through one provider hub and two labelled central ports. Thin paths, one moving packet, clear incoming/outgoing distinction. |
| title-demote-to-label | Start of web and mobile chapters | A short headline settles into a small section label as the actual interface expands. |
| spotlight-hero-card | Mandatory disposition | Briefly isolate the real form, move closer, then hold it readable. Adapt the recipe's lift/settle; greatly reduce theatrical darkening and perspective for legibility. Use once as a hero treatment. |
| line-carry-transition | CRM result to mobile chapter | A line belonging to the saved timeline entry extends and forms the mobile presentation frame. One signature transition only. |
| radial-ripple-phone-chips | Flutter introduction | Actual portrait recording on a nearly front-facing phone, soft low-contrast rings behind it, two short feature captions outside the footage. Rings fade during reading. |
| type-and-filter | Web lead demonstration | Show an actual search/filter action and its result if available in captures. Never animate an invented product result. |
| crane-rise-reveal | Reports | Begin on one real result, pull back to establish the dashboard, then stop. Preserve actual values. |
| blur-slide | Chapter captions | Short restrained text entrances; fully sharp during the hold. Reuse consistently. |

Optional only if already easy: voice-waveform-live over the call sequence, driven by the actual call audio. Otherwise identify the waveform as illustrative; never imply decorative bars are measured audio. Avoid carousel spins, glitches, particle fractures, explosive cards and repeated white flashes.

## Revised 180-second edit

| Timeline | Content and explanation |
|---|---|
| 0:00–0:12 | Existing 3D missed-call hook, tightened. State the business problem quickly. |
| 0:12–0:25 | MY CONNECT reveal and central telephony: one provider account, two central numbers, multiple branches. Improve existing world and overlay the routing recipe. |
| 0:25–0:50 | Website: explain role-specific dashboards, branch administration, employee extensions, lead import and assignment. Use readable actual UI. Spend time on actions and their results; compress sign-in and remove the wrong-password detour. |
| 0:50–1:25 | Core call workflow: correct owner receives the call, call ends, mandatory outcome opens, outcome/note/follow-up are saved into the CRM timeline. Alternate short 3D context with longer readable UI evidence. Make disposition the hero sequence. |
| 1:25–1:50 | Dedicated Flutter walkthrough using the supplied recording. Show My day, leads and status chips, populated overdue follow-ups, and call history. Explain what the user can see and navigate. |
| 1:50–2:14 | Website control: role restrictions, authorised recordings, audit log and branch isolation. Show actual evidence, with simulation labels where applicable. |
| 2:14–2:30 | Team dashboard, branch/employee reports and export. Explain how managers use the results. |
| 2:30–2:43 | ARIA: clearly distinguish demonstrated features from illustration and capabilities awaiting live-line validation. |
| 2:43–2:52 | Architecture: connect web and Flutter clients to the actual backend and services. Verify stack names against current code. |
| 2:52–3:00 | Improved 3D logo close, live URL, QR and team. Hold final details still and readable. |

Aim for roughly 60% product evidence, 25% 3D context and 15% typography/diagrams; this is a guide, not a quota. Preserve required challenge coverage. Explain user benefit and resulting behaviour instead of simply naming menu items.

## Flutter edit notes — inspect exact cut points before editing

The following are approximate source positions from sampled frames, not frame-accurate cut instructions:

- 0–8 s: My day dashboard; account menu is open in part of the beginning. Prefer the unobstructed dashboard around 6–8 s.
- 9–15 s: Leads with statuses and scrolling. Choose a settled moment followed by a short intentional scroll.
- 16–21 s: Populated overdue follow-ups. Useful evidence.
- 22–26 s: Today/Upcoming views appear empty or loading in samples. Omit loading and empty views from this short walkthrough.
- 27–35 s: Call history, durations and recorded outcomes. Choose two or three readable entries.
- 36–42 s: Return to Leads. Use only if needed for the end composition.

The recording identifies Arvind Kumar as Super Admin, extension 1001. Do not label this as Priya's employee login. Use a chapter transition that establishes it as a separate mobile walkthrough. Do not imply it shows the same call or demonstrates live web/mobile synchronisation.

The visible banner says simulator mode, with calls placed from the web app. Preserve this distinction with a readable caption such as "Flutter app • simulator walkthrough". This clip demonstrates navigation, lists, follow-ups and history; it does not prove native incoming ringing, a live mobile call, or mobile disposition entry. Do not manufacture those actions.

Keep the recording in portrait, with preserved aspect ratio and modest scaling. A phone about 850–900 px tall leaves room for a concise explanation alongside it in a 1080p frame. This is a compressed 576-pixel-wide source: avoid extreme zooms or promises of restored fine detail. Remove the recorder status strip only if cleanly possible without hiding product content; retain a clear simulator label outside the video. Mute source audio unless inspected and intentionally used. Use normal-speed readable holds, cut dead time, and avoid slowing scrolling excessively.

Suggested mobile narration (adjust to final timing): "MY CONNECT also has a Flutter app. My day brings activity and overdue follow-ups together. The Leads view shows contact status, Follow-ups keeps pending work visible, and call history shows earlier conversations and outcomes. This walkthrough uses our simulator data."

Website narration should explain the actual workflow: admins organise branches and people, assign leads, employees handle calls and save outcomes, managers review permitted records and reports. Verify every sentence. Keep the web/mobile feature distinction clear.

## Execution within approximately two hours

1. First 10 min: inspect current source state and assets; lock revised timeline and mobile cut points; establish the baseline render speed. Avoid interfering with an active render.
2. Next 35 min: shared 3D improvements, readable UI composition and the few chosen motion treatments. Integrate the mobile source as an actual time-synchronised video texture or pre-rendered segment, not static placeholders.
3. Next 20 min: revise narration/captions, cut the mobile chapter and align key actions with speech. Preserve a usable audio fallback if new narration cannot be generated in time.
4. Next 10 min: render representative frames and short motion checks for 3D, the disposition form and mobile playback. Correct visible faults immediately; do not wait for a review conversation to continue routine work.
5. Reserve at least the final 45 min for export, end-to-end playback, correction of severe defects and upload. Start the final render earlier if measured throughput requires it. Render changed chunks and reuse compatible unchanged chunks when reliable. Do not blindly change frame rate, codecs or chunk settings.

Required checks: exact duration within submission limit; no frozen/black/unloaded mobile frames; deterministic seeking during offline render; correct aspect ratio; readable captions; no missing fonts or clipped UI; narration matches scenes; simulation labels readable; final link/QR correct; final MP4 plays with audio. Make a submission-friendly export as well as a master if time permits.

Deliver new MP4 paths, a refreshed contact sheet and a short account of the actual changes and any remaining limitations. Complete the implementation and render; do not stop at a plan.
