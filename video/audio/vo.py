# Narration with Kokoro-82M (local, Apache-2.0). Each line must start at its time and end before the next beat.
import json, soundfile as sf, numpy as np
from kokoro_onnx import Kokoro
k = Kokoro(r"D:\sih_2nd_ps_video\voice\models\kokoro-v1.0.onnx", r"D:\sih_2nd_ps_video\voice\models\voices-v1.0.bin")
L = [
 (1.0, 5.0, "A customer calls your branch. It rings. And rings."),
 (6.0, 9.8, "Nobody answers. Nobody even knows they called."),
 (10.9, 17.0, "Across branches, every team has its own numbers, its own spreadsheets, its own way of working."),
 (17.5, 24.3, "Leads go cold. Recordings sit on personal phones. And head office sees none of it."),
 (25.6, 29.6, "This is My Connect. One platform, one provider account."),
 (30.2, 34.6, "Two central numbers. One in, one out. Shared by every branch."),
 (35.9, 40.8, "Everyone signs in to their own dashboard: admin, branch, team leader, employee."),
 (41.2, 44.8, "Only the Super Admin controls the telephony."),
 (45.2, 48.8, "New employee? Their extension is generated on the spot."),
 (49.2, 54.6, "Leads import from Excel or C S V, then get assigned, shared out, or reassigned."),
 (55.9, 60.8, "Now a customer dials the central number. My Connect finds the right person."),
 (61.4, 65.6, "The lead's owner, in Chennai. Priya's line rings."),
 (67.0, 72.6, "Every answered call is recorded automatically. There is no off switch."),
 (75.4, 83.8, "The moment the call ends, the outcome form opens. It can't be skipped, and no new call goes out until it's saved."),
 (84.4, 89.8, "Outcome, lead status, follow-up. All saved in the C R M, together."),
 (90.4, 95.8, "Calling out? The customer sees the central outgoing number, never a personal one."),
 (96.2, 99.6, "Need a colleague? Transfer the call."),
 (100.9, 105.8, "Employees never see recordings. Not in the menu, not in the data."),
 (106.2, 110.8, "Only authorised admins can play them, and every play is logged."),
 (111.2, 119.6, "Each branch sees only its own data. Team leaders watch their team live: who's calling, what's pending, what converted."),
 (120.9, 127.8, "Reports by branch and by employee. Answered, missed and failed calls, durations, conversions, follow-ups."),
 (128.4, 132.6, "Exported to Excel, C S V or P D F, in one click."),
 (135.9, 142.8, "And when nobody is free? Aria, our A I voice agent, picks up. No call just disappears."),
 (142.9, 149.0, "Describe a campaign, and Aria calls your leads, in calling hours, skipping Do Not Call."),
 (149.4, 154.6, "Every recorded call is transcribed, summarised, and scored for quality."),
 (155.9, 162.6, "Under the hood: React and Flutter, Node and Express, my sequel eight, Redis, live web sockets, and Exotel."),
 (163.0, 171.8, "Role-based access. Branch isolation on every query. Private recordings, and a full audit trail. Add a branch, not a phone number."),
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
    fn = f"vo/L{i+1:02d}.wav"; sf.write(fn, a, sr)
    out.append({"t": t0, "end_by": t1, "dur": round(len(a) / sr, 2), "speed": round(sp, 3), "file": fn, "text": s})
    print(f"L{i+1:02d} {t0:6.1f} dur {len(a)/sr:4.1f} room {room:4.1f} speed {sp:.2f}")
json.dump(out, open("vo/lines.json", "w"), indent=1)
