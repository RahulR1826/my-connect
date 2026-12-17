# Narration with Kokoro-82M (local, Apache-2.0). Each line must start at its time and end before the next beat.
import json, soundfile as sf, numpy as np
from kokoro_onnx import Kokoro
k = Kokoro(r"D:\sih_2nd_ps_video\voice\models\kokoro-v1.0.onnx", r"D:\sih_2nd_ps_video\voice\models\voices-v1.0.bin")
L = [
 (0.5, 4.0, "A customer calls your branch. It rings, and rings."),
 (4.6, 8.3, "Nobody answers. Nobody even knows they called."),
 (8.7, 12.2, "Leads go cold, and head office sees none of it."),
 (15.1, 15.95, "My Connect."),
 (16.0, 19.3, "One platform. One provider account. Every branch."),
 (19.45, 24.8, "Two central numbers, one in and one out, shared by every branch."),
 (26.6, 29.4, "Everyone gets a dashboard for their role."),
 (29.8, 33.9, "Only the Super Admin controls the telephony."),
 (34.3, 38.9, "Add an employee, and their extension is generated on the spot."),
 (39.3, 42.9, "Leads import from Excel or C S V."),
 (43.3, 49.7, "Every lead gets an owner. Assign by hand, distribute automatically, or reassign later."),
 (51.6, 54.9, "A customer dials the central number."),
 (55.2, 58.9, "My Connect finds a free colleague in Chennai."),
 (59.3, 63.8, "Priya's line rings, and she answers right in the browser."),
 (64.2, 69.4, "Every answered call is recorded automatically. There is no off switch."),
 (69.8, 79.8, "When the call ends, the outcome form opens by itself. Priya picks the outcome, adds a note and a follow-up. Until it's saved, she can't place another call."),
 (80.2, 84.8, "Outcome, status and follow-up land in the lead's history, together."),
 (86.6, 88.9, "My Connect also has a Flutter app."),
 (89.1, 92.4, "My day brings today's calls and overdue follow-ups together."),
 (92.8, 96.8, "Leads lists every contact with its current status."),
 (97.3, 101.8, "Follow-ups keeps overdue work in plain view."),
 (102.4, 109.6, "Call history shows earlier calls, with durations and outcomes. This walkthrough uses simulator data."),
 (111.6, 115.9, "Employees never see recordings. Not in the menu, not in the data."),
 (116.3, 121.9, "Only authorised admins can play them, and every play is logged."),
 (122.3, 127.9, "Each branch sees only its own data. A lead from another branch is simply not found."),
 (128.3, 133.9, "The audit log shows who did what, and when."),
 (135.4, 138.9, "Team leaders watch their team live."),
 (139.3, 144.8, "Reports break results down by branch and employee: answer rate, talk time, conversions."),
 (145.2, 149.8, "Export them to Excel, C S V or P D F, in one click."),
 (151.4, 155.9, "When nobody is free, Aria, our A I voice agent, steps in."),
 (156.3, 162.8, "Describe a campaign in plain words, and Aria works through your leads in calling hours."),
 (164.4, 171.7, "Under the hood: React and Flutter, a Node and Express A P I, my sequel, Redis, live web sockets, and Exotel."),
 (172.6, 177.0, "My Connect. Every call, accounted for."),
]
out = []
for i, (t0, t1, s) in enumerate(L):
    room = t1 - t0; sp = 1.0
    for _ in range(6):
        a, sr = k.create(s, voice="am_michael", speed=sp, lang="en-us")
        nz = np.where(np.abs(a) > 0.01)[0]; a = a[max(0, nz[0] - 600): nz[-1] + 2400]
        if len(a) / sr <= room or sp >= 1.3: break
        sp = min(1.3, sp * (len(a) / sr) / room * 1.02)
    fn = f"vo3/L{i+1:02d}.wav"; sf.write(fn, a, sr)
    out.append({"t": t0, "end_by": t1, "dur": round(len(a) / sr, 2), "speed": round(sp, 3), "file": fn, "text": s})
    print(f"L{i+1:02d} {t0:6.1f} dur {len(a)/sr:4.1f} room {room:4.1f} speed {sp:.2f}")
json.dump(out, open("vo3/lines.json", "w"), indent=1)
