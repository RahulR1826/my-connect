from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether)
import sys

OUT = sys.argv[1]
URL = 'https://myconnect-cnvl.onrender.com'
INK = colors.HexColor('#1B2140'); ACC = colors.HexColor('#3B4FD9'); SOFT = colors.HexColor('#EEF0FB')
MUTED = colors.HexColor('#5B6178'); LINE = colors.HexColor('#D5D8E6'); WARN = colors.HexColor('#FFF4E0')

s = {}
s['h0'] = ParagraphStyle('h0', fontName='Helvetica-Bold', fontSize=26, leading=31, textColor=INK, spaceAfter=6)
s['sub'] = ParagraphStyle('sub', fontName='Helvetica', fontSize=12.5, leading=17, textColor=MUTED, spaceAfter=14)
s['h1'] = ParagraphStyle('h1', fontName='Helvetica-Bold', fontSize=17, leading=22, textColor=INK, spaceBefore=4, spaceAfter=8)
s['h2'] = ParagraphStyle('h2', fontName='Helvetica-Bold', fontSize=12.5, leading=16, textColor=ACC, spaceBefore=10, spaceAfter=5)
s['p'] = ParagraphStyle('p', fontName='Helvetica', fontSize=10, leading=14.5, textColor=INK, spaceAfter=5)
s['small'] = ParagraphStyle('small', fontName='Helvetica', fontSize=8.8, leading=12, textColor=MUTED)
s['cell'] = ParagraphStyle('cell', fontName='Helvetica', fontSize=9.2, leading=12.5, textColor=INK)
s['cellb'] = ParagraphStyle('cellb', parent=s['cell'], fontName='Helvetica-Bold')
s['th'] = ParagraphStyle('th', parent=s['cell'], fontName='Helvetica-Bold', textColor=colors.white)
s['bul'] = ParagraphStyle('bul', parent=s['p'], leftIndent=12, bulletIndent=2, spaceAfter=3)

P = lambda t, st='p': Paragraph(t, s[st])
def bullets(items): return [Paragraph(i, s['bul'], bulletText='-') for i in items]

def table(rows, widths, head=True, zebra=True, heights=None):
    data = [[c if not isinstance(c, str) else Paragraph(c, s['th'] if (head and r == 0) else s['cell']) for c in row] for r, row in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1 if head else 0, rowHeights=heights)
    st = [('VALIGN', (0, 0), (-1, -1), 'TOP'), ('LINEBELOW', (0, 0), (-1, -1), 0.4, LINE),
          ('TOPPADDING', (0, 0), (-1, -1), 5), ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
          ('LEFTPADDING', (0, 0), (-1, -1), 6), ('RIGHTPADDING', (0, 0), (-1, -1), 6)]
    if head: st.append(('BACKGROUND', (0, 0), (-1, 0), INK))
    if zebra:
        for r in range(1 if head else 0, len(rows)):
            if r % 2 == 0: st.append(('BACKGROUND', (0, r), (-1, r), SOFT))
    t.setStyle(TableStyle(st)); return t

def box(text, bg=SOFT):
    t = Table([[Paragraph(text, s['cell'])]], colWidths=[174 * mm])
    t.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, -1), bg), ('LEFTPADDING', (0, 0), (-1, -1), 9),
                           ('RIGHTPADDING', (0, 0), (-1, -1), 9), ('TOPPADDING', (0, 0), (-1, -1), 7), ('BOTTOMPADDING', (0, 0), (-1, -1), 7)]))
    return t

W3 = [9 * mm, 95 * mm, 70 * mm]
def steps(title, intro, rows):
    """rows: (do, expect). A test with a check column."""
    out = [P(title, 'h2')]
    if intro: out.append(P(intro))
    data = [['#', 'Do this', 'You should see']] + [[str(i + 1), d, e] for i, (d, e) in enumerate(rows)]
    out.append(table(data, W3))
    out.append(Spacer(1, 3)); out.append(P('Result:  [  ] Worked      [  ] Problem (write it in the table on the last page)', 'small'))
    return out

def footer(c, doc):
    c.saveState(); c.setFont('Helvetica', 8); c.setFillColor(MUTED)
    c.drawString(18 * mm, 10 * mm, 'MY CONNECT  |  Test and demo guide  |  Team ATMEN, Innovex CS-03')
    c.drawRightString(192 * mm, 10 * mm, f'Page {doc.page}'); c.restoreState()

story = []
# ── Cover ──
story += [Spacer(1, 30 * mm), P('MY CONNECT', 'h0'),
          P('Test guide and demo script', 'h1'),
          P('Enterprise telecalling ERP and CRM: two central numbers for every branch, an extension for every employee, every call outcome saved to the CRM.', 'sub'),
          table([['Website', f'<b>{URL}</b>'], ['Customer phone (simulator)', f'{URL}/phone'],
                 ['Demo password (all accounts)', '<b>Demo@1234</b>  (one-click demo buttons on the sign-in page)'],
                 ['Team', 'Team ATMEN  |  Innovex CS-03, sponsor OK BOZ']], [55 * mm, 119 * mm], head=False),
          Spacer(1, 8 * mm),
          P('How to use this document', 'h2'),
          table([['Part', 'For', 'What it is'],
                 ['<b>Part 1</b>  Before you start', 'Tester', 'Set up two browser tabs, the microphone and the demo accounts.'],
                 ['<b>Part 2</b>  Tests 1 to 9', 'Tester', 'Step-by-step checks with what you should see. Tick each one.'],
                 ['<b>Part 3</b>  Demo script', 'Presenter', 'The order to show every feature of the website and the mobile app, scene by scene, with what to say.'],
                 ['<b>Part 4</b>  Reference', 'Both', 'Accounts, numbers, fixes for common problems, and a page to note issues.']],
                [42 * mm, 24 * mm, 108 * mm]),
          PageBreak()]

# ── Part 1 ──
story += [P('Part 1. Before you start', 'h1'),
          P('You need a laptop or desktop with <b>Google Chrome</b>, a working <b>microphone</b> and <b>headphones</b> (so the two tabs do not echo). No phone and no app are needed for the tests: one tab plays the employee, the other plays the customer, and the call runs between the two tabs.'),
          P('1. Open the two tabs side by side', 'h2'),
          table([['Tab', 'Address', 'It plays'],
                 ['<b>Tab A</b>', f'{URL}/login', 'The company: employee, team leader or admin'],
                 ['<b>Tab B</b>', f'{URL}/phone', 'The customer\'s phone']], [20 * mm, 92 * mm, 62 * mm]),
          Spacer(1, 4),
          P('2. Wait for the server to wake up', 'h2'),
          P('The site runs on a free server that sleeps when nobody uses it. The first page can take <b>up to one minute</b>. After that it is fast. If a page shows an error at the start, wait 30 seconds and press <b>F5</b>.'),
          P('3. Allow the microphone', 'h2'),
          P('When Chrome asks "Use your microphone?", click <b>Allow</b> in both tabs. If you clicked Block by mistake: click the lock icon left of the address, set Microphone to Allow, and reload.'),
          P('4. The demo accounts', 'h2'),
          P('On the sign-in page, under <b>"Or try a demo account"</b>, click a name to sign in. No typing is needed. To change person, use <b>Sign out</b> (top right, your name), then click another name.'),
          table([['Name (click on sign-in page)', 'Role', 'Branch', 'Extension / email'],
                 ['Arvind Kumar', 'Super Admin', 'All branches', '1001  /  superadmin@myconnect.demo'],
                 ['Lakshmi Narayanan', 'Branch Admin', 'Chennai HQ', 'chennai.admin@myconnect.demo'],
                 ['Sanjay Rao', 'Branch Admin', 'Bengaluru', 'bengaluru.admin@myconnect.demo'],
                 ['Meena Krishnan', 'Team Leader', 'Chennai Sales', 'chennai.tl@myconnect.demo'],
                 ['Priya Raman', 'Employee', 'Chennai Sales', '1009  /  priya@myconnect.demo'],
                 ['Arjun Iyer', 'Employee', 'Chennai Sales', 'arjun@myconnect.demo']],
                [46 * mm, 28 * mm, 30 * mm, 70 * mm]),
          Spacer(1, 4),
          box('<b>The customer used in the tests:</b> lead <b>Ishita Murthy</b>, phone <b>+919896074567</b>, owned by Priya Raman (Chennai). '
              'Typing this number in Tab B makes the customer phone "be" Ishita, so Priya sees her name and history when she calls.'),
          Spacer(1, 4),
          box('<b>Note for the organiser:</b> these tests use the built-in <b>simulator</b> (browser-to-browser calls). Keep Super Admin > Central telephony set to '
              '<b>Built-in simulator</b> while the tester works. If it is switched to Exotel, calls go to real phones instead and Tests 1 to 4 will not work in the browser.', WARN),
          PageBreak()]

# ── Part 2 ──
story += [P('Part 2. Tests', 'h1'),
          P('Do the tests in order. Each table says what to do and what you should see. If what you see is different, tick "Problem" and write it on the last page with the time.')]
story += steps('Test 1. A customer calls in and reaches an employee by extension',
               'Shows: central incoming number, routing by extension, incoming call alert with the customer\'s CRM details, automatic recording, the outcome form.',
               [('Tab A: click <b>Priya Raman</b> on the sign-in page.', 'Priya\'s dashboard. Top bar shows the two central numbers and "Your extension 1009".'),
                ('Tab A: in the top-right status menu change <b>Offline</b> to <b>Available</b>.', 'Status shows Available.'),
                ('Tab B: type <b>+919896074567</b> and click <b>Use this number</b>.', 'The phone shows the number, "Connected", and "Calling +91 44 4000 1000" (the central incoming number).'),
                ('Tab B: on the keypad type the extension <b>1009</b>, then press <b>Call</b>.', 'Tab B shows it is ringing.'),
                ('Tab A: look at the incoming call.', 'A ringing panel with <b>Ishita Murthy</b>, her lead status and recent history.'),
                ('Tab A: <b>Answer</b>. Say a few words.', 'Both tabs show the call connected with a timer. You hear your voice in the other tab.'),
                ('Either tab: <b>Hang up</b>.', 'Tab A opens the <b>call outcome form</b> by itself.'),
                ('Tab A: choose an outcome, for example <b>Call back later</b>, pick a date and time, add a note, and <b>Save</b>.', 'The form closes. A confirmation appears.'),
                ('Tab A: open <b>Calls</b>, then <b>Follow-ups</b>.', 'The call is listed as incoming and answered. The call-back is in Follow-ups at the time you chose.')])
story += steps('Test 2. The employee calls the customer (outbound)',
               'Shows: calling an assigned lead from the CRM, the central outgoing number as caller ID, the lead timeline.',
               [('Keep Tab B open with the same number (Ishita).', 'Tab B shows "Connected".'),
                ('Tab A (Priya): open <b>Leads</b>, click <b>Ishita Murthy</b>.', 'Lead page with details, status, next-best-action suggestion and timeline.'),
                ('Tab A: click <b>Call</b>.', 'Tab B rings and shows the caller as the central outgoing number <b>+91 44 4000 2000</b>.'),
                ('Tab B: <b>Answer</b>, talk, then <b>Hang up</b>.', 'Tab A opens the outcome form.'),
                ('Tab A: pick an outcome (e.g. <b>Interested</b>) and <b>Save</b>.', 'Back on the lead page.'),
                ('Tab A: scroll the lead\'s <b>timeline</b>.', 'Both calls from Test 1 and Test 2, with outcomes and notes, newest first. The lead status has changed to match.')])
story += steps('Test 3. The outcome form cannot be skipped (business rule 8)', None,
               [('Tab A: call Ishita again from her lead page. Answer in Tab B, then hang up.', 'The outcome form opens.'),
                ('Tab A: try to close the form, click outside it, or press Esc.', 'The form stays open. There is no way to skip it.'),
                                ('Tab A: save any outcome.', 'Now you can make the next call. (The server also refuses a new call while an outcome is owed.)')])
story += steps('Test 4. A missed call becomes one follow-up', None,
               [('Tab A (Priya): set status to <b>Offline</b>.', 'Status shows Offline.'),
                ('Tab B: call extension <b>1009</b> again and let it ring until it ends.', 'Tab B shows the call was not answered.'),
                ('Tab A: open <b>Calls</b>.', 'A <b>missed</b> incoming call from Ishita.'),
                ('Tab A: open <b>Follow-ups</b>.', 'Exactly <b>one</b> new call-back for Ishita, for the missed call.')])
story += steps('Test 5. Employees never get recordings (rules 6 and 7)', None,
               [('Tab A as Priya: look at the left menu.', 'There is no <b>Recordings</b> item for an employee.'),
                ('Tab A: open <b>Calls</b> and click the call from Test 1.', 'Outcome, duration and AI summary only. No audio player, no transcript.'),
                ('Sign out. Click <b>Lakshmi Narayanan</b> (Chennai Branch Admin). Open <b>Recordings</b>.', 'Chennai recordings only, with a player. Press play: it plays.'),
                ('Sign out. Click <b>Arvind Kumar</b> (Super Admin). Open <b>Audit log</b>.', 'The recording play you just did is listed: who, which call, when.')])
story += steps('Test 6. Each branch sees only its own data (rule 10)', None,
               [('Sign in as <b>Sanjay Rao</b> (Bengaluru Branch Admin). Open <b>Leads</b> and search <b>Ishita</b>.', 'No result: Ishita is a Chennai lead.'),
                ('Open <b>Calls</b> and <b>People &amp; extensions</b>.', 'Only Bengaluru calls and people.'),
                ('Sign in as <b>Meena Krishnan</b> (Team Leader).', 'Her team\'s members, leads, live call board and follow-ups only.'),
                ('Sign in as <b>Arvind Kumar</b> (Super Admin).', 'All branches. The menu also has Branches, Central telephony, Compliance, Audit log and AI studio.')])
story += steps('Test 7. Import leads from Excel or CSV (Branch Admin)', None,
               [('Sign in as <b>Lakshmi Narayanan</b>. Open <b>Leads</b>, then <b>Import</b>.', 'The import page.'),
                ('Click <b>Download template</b>. Open it, add 2 or 3 rows (name, phone, etc.), save it.', 'A CSV file with your rows.'),
                ('Upload the file.', 'A <b>dry run</b>: every row is checked and problems (bad phone, duplicate) are shown before anything is saved.'),
                ('Confirm the import and choose how to assign (e.g. round robin).', 'The new leads appear in Leads, assigned to employees.')])
story += steps('Test 8. Reports and export', None,
               [('Sign in as <b>Arvind Kumar</b>. Open <b>Reports</b>.', 'Branch-wise and employee-wise performance, incoming/outgoing, answered/missed, durations, conversions.'),
                ('Change the period and the branch filter.', 'The numbers update.'),
                ('Export as <b>Excel</b>, <b>CSV</b> and <b>PDF</b>.', 'Three files download. Each download is recorded in the Audit log.')])
story += steps('Test 9. Central telephony is Super Admin only (rules 1 to 3)', None,
               [('As <b>Arvind Kumar</b>, open <b>Central telephony</b>.', 'One provider, exactly two central numbers, encrypted credentials, webhook health. Branches have no numbers of their own.'),
                ('Sign in as <b>Lakshmi Narayanan</b> and look for Central telephony.', 'It is not in her menu, and she cannot open it.'),
                ('Do not change any setting here during the test.', '-')])
story.append(PageBreak())

# ── Part 3 Demo ──
story += [P('Part 3. Demo script: showing every feature', 'h1'),
          P('Use this for the demo video and the finale. Show the scenes in this order; it follows the problem statement\'s modules A to G, then the AI features, then the mobile app. '
            'Times are a guide for a 12 to 15 minute demo. Open the site a minute before you start so the server is awake.'),
          box('<b>Opening line:</b> "A multi-branch company runs all its telecalling on two central numbers. Every employee has an extension, every call is recorded, '
              'and every outcome lands in one CRM. MY CONNECT is that system, on the web and on the phone."')]

def scene(no, title, mins, rows, say):
    out = [P(f'Scene {no}. {title}  <font color="#5B6178" size="9">({mins})</font>', 'h2')]
    data = [['#', 'Click / show', 'Point out']] + [[str(i + 1), a, b] for i, (a, b) in enumerate(rows)]
    out.append(table(data, [9 * mm, 80 * mm, 85 * mm]))
    out.append(Spacer(1, 3)); out.append(P(f'<i>Say:</i> "{say}"', 'small'))
    return out

story += scene(1, 'Landing page and sign-in', '1 min', [
    (f'Open <b>{URL}</b>.', 'Two numbers, every branch. "How a call works", "The ten rules", "Who sees what".'),
    ('Click <b>Sign in</b>.', 'Individual logins; one-click demo accounts for each role.')],
    'Customers call one number, employees call out from one number, and every branch shares them.')
story += scene(2, 'Super Admin panel (module A)', '2 min', [
    ('Sign in as <b>Arvind Kumar</b>. <b>Overview</b>.', 'Organisation dashboard: calls today, answer rate, missed, talk time, conversions, QA average; switch Today / 7 / 30 days.'),
    ('<b>Branches</b>, then <b>People &amp; extensions</b>.', '3 branches, teams, 18 people, roles, auto-generated unique extensions 1001 to 1018.'),
    ('<b>Central telephony</b>.', 'Rules 1 to 3: one provider account, exactly two numbers, encrypted credentials, webhook URLs and health. Simulator or Exotel (live).'),
    ('<b>Audit log</b> and <b>Compliance</b>.', 'Every sensitive action is audited. Compliance Centre: Do Not Call list, consent, retention.')],
    'Only the Super Admin manages telephony. Branches never get their own numbers or accounts.')
story += scene(3, 'Branch Admin panel (module B)', '1.5 min', [
    ('Sign out, sign in as <b>Lakshmi Narayanan</b>.', 'Everything is scoped to Chennai.'),
    ('<b>Leads</b> > <b>Import</b>: upload a CSV.', 'Dry run shows problem rows first; then distribute by round robin, least loaded or workload-aware.'),
    ('<b>Leads</b>: select some, <b>reassign</b>.', 'Assign and reassign leads to employees.'),
    ('<b>Recordings</b>: play one.', 'Branch Admin hears only their own branch; the play is audited (rule 7).')],
    'A branch admin runs their branch, but cannot see another branch or touch telephony.')
story += scene(4, 'Team Leader panel (module C)', '1 min', [
    ('Sign in as <b>Meena Krishnan</b>.', 'Team members and their status, live call board, team leads, follow-ups, conversions, pending work.')],
    'The team leader sees who is on a call right now and what is pending.')
story += scene(5, 'Employee calling, live (modules D and E)', '3 min', [
    ('Sign in as <b>Priya Raman</b>, set <b>Available</b>. Open Tab B /phone as Ishita (+919896074567).', 'Employee dashboard: own leads, calls, follow-ups.'),
    ('Tab B dials extension <b>1009</b>. Answer in Tab A.', 'Incoming call alert with CRM context; routed by extension; recorded automatically (rule 5).'),
    ('Hang up.', 'The outcome form opens by itself and cannot be skipped (rule 8). Save a call-back.'),
    ('From Ishita\'s lead page click <b>Call</b>; answer in Tab B.', 'Outbound from the central outgoing number. Outcome form again.'),
    ('Show the lead <b>timeline</b> and <b>Follow-ups</b>.', 'Rule 9: call, outcome, status and follow-up saved together in the CRM.'),
    ('<i>Optional, real phones:</i> switch Central telephony to Exotel and call a lead.', 'The employee\'s mobile rings first, then the customer sees the central number. Inbound: call the ExoPhone and enter the extension.')],
    'No phone line needed for the demo: this tab is the customer\'s handset. With Exotel the same flow rings real mobiles.')
story += scene(6, 'CRM and reports (modules F and G)', '1.5 min', [
    ('<b>Leads</b>: filters, status, Do Not Call.', 'One customer database, status and conversion tracking, consent and DND.'),
    ('<b>Reports</b>: branch-wise, employee-wise; export Excel / CSV / PDF.', 'Answered / missed / failed, duration, conversions, follow-up productivity; every export audited.')],
    'Every call outcome becomes CRM data and shows up in the reports straight away.')
story += scene(7, 'AI features (beyond the brief)', '2 min', [
    ('<b>Calls</b>: open a completed call.', '<b>Call review</b>: transcript, summary and a 7-point QA score computed from fixed weights.'),
    ('<b>Call quality</b>.', 'QA scores by employee and team; coaching points.'),
    ('Lead page: <b>next best action</b>.', '<b>Lead intelligence</b>: suggested next step; the employee can accept or override.'),
    ('After a call: the <b>wrap-up copilot</b> in the outcome form.', 'Suggests the outcome with evidence from the call. Advice only; the employee decides.'),
    ('<b>AI studio</b> > <b>AI campaigns</b>, <b>Voice agent</b>, <b>AI insights</b>.', '<b>ARIA</b> voice agent: campaigns to CRM leads, answers missed calls (overflow), hands over to a human; results saved once to the CRM.')],
    'ARIA calls over Twilio, people call over Exotel, and everything lands in one CRM.')
story += scene(8, 'Employee mobile app (Flutter)', '2 min', [
    ('Install the Android app (APK) and open it. Server: <b>' + URL + '</b>. Sign in as <b>priya@myconnect.demo</b> / Demo@1234.', 'Same server, same rules and same branch scope as the web. Token kept in the Android Keystore.'),
    ('<b>My day</b>.', 'Today\'s calls, talk time, overdue follow-ups, QA average and a "Call next" list.'),
    ('<b>Leads</b> > a lead.', 'Search and filters; call, change status, Stop calls (DND), consent, next best action, schedule follow-up, notes, timeline.'),
    ('<b>Follow-ups</b>.', 'Overdue, today, upcoming; mark done or move.'),
    ('<b>Calls</b> > a call.', 'History with the saved outcome, AI summary and QA feedback. No recordings on the phone (rule 6).'),
    ('With Exotel live: tap <b>Call</b> on a lead.', 'The employee\'s own mobile rings, then the customer. When it ends, the full-screen outcome form opens and cannot be dismissed.'),
    ('Top bar: availability.', 'Available, on break, offline. Push notifications for incoming calls and due follow-ups when Firebase is set up.')],
    'Field staff get the same CRM in their pocket; the server enforces the same rules on both.')
story += scene(9, 'Close: architecture and security', '1 min', [
    ('Show the architecture slide or docs/ARCHITECTURE.md.', 'React + Node/Express, MySQL 8, Redis, private S3-compatible storage, Socket.IO, Exotel, Flutter; Docker on Render.'),
    ('Security points.', 'Role-based access, one branch-scope filter that fails closed (another branch\'s record answers 404), encrypted telephony credentials, signed webhooks, audit log, rate-limited sign-in.')],
    'The same scope filter covers every query, report, socket, file and AI job.')
story += [Spacer(1, 4), box('<b>Be honest in the demo:</b> Exotel outgoing and incoming calls were verified live on a trial account. '
          'ARIA campaigns and overflow are built and tested with simulated providers but not yet run on a live line. Plivo is listed but not implemented.', WARN),
          PageBreak()]

# ── Part 4 ──
story += [P('Part 4. Reference', 'h1'), P('Numbers in the demo data', 'h2'),
          table([['What', 'Number'], ['Central incoming (customers call)', '+91 44 4000 1000 (simulator)'],
                 ['Central outgoing (caller ID)', '+91 44 4000 2000 (simulator)'], ['Extensions', '1001 to 1018'],
                 ['Test customer: Ishita Murthy (Priya\'s lead)', '+919896074567'], ['Other leads', 'Ramesh Das +919810414711']], [95 * mm, 79 * mm]),
          P('If something goes wrong', 'h2'),
          table([['Problem', 'Fix'],
                 ['The page is blank or shows an error at first', 'The free server is waking up. Wait 30 to 60 seconds and press F5.'],
                 ['Tab A never rings', 'Priya must be <b>Available</b>. Tab B must show "Connected". Check the extension is 1009.'],
                 ['No sound', 'Allow the microphone in both tabs (lock icon left of the address). Use headphones.'],
                 ['Cannot start a new call', 'An outcome is still owed. Save the outcome form first (rule 8).'],
                 ['A menu item is missing', 'That role is not allowed to see it. That is expected; check the role in Part 1.'],
                 ['Signed in as the wrong person', 'Top right > Sign out, then click the right name.']], [70 * mm, 104 * mm]),
          P('Issues found', 'h2'),
          table([['Test', 'Time', 'What happened (and a screenshot if you can)']] + [['', '', ''] for _ in range(8)],
                [20 * mm, 22 * mm, 132 * mm], zebra=False, heights=[None] + [13 * mm] * 8)]

doc = SimpleDocTemplate(OUT, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=17 * mm,
                        title='MY CONNECT: test guide and demo script', author='Team ATMEN')
doc.build(story, onFirstPage=footer, onLaterPages=footer)
print('ok')
