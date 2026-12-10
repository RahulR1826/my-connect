// Customer 360 on the phone: who the customer is, the call button, the suggested next step, Do Not Call and
// consent, follow-ups, and the full history (people's calls and ARIA's in one timeline).
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../format.dart';
import '../theme.dart';
import '../widgets.dart';
import 'call_detail_screen.dart';

class LeadDetailScreen extends StatefulWidget {
  const LeadDetailScreen({super.key, required this.leadId});
  final String leadId;
  @override
  State<LeadDetailScreen> createState() => _LeadDetailScreenState();
}

class _LeadDetailScreenState extends State<LeadDetailScreen> {
  Key _reloadKey = UniqueKey();
  void _reload() => setState(() => _reloadKey = UniqueKey());

  @override
  Widget build(BuildContext context) {
    final api = AppScope.of(context).session.api;
    return Scaffold(
      appBar: AppBar(title: const Text('Lead')),
      body: Loader<List<dynamic>>(
        key: _reloadKey,
        load: () => Future.wait([
          api.get('/leads/${widget.leadId}'),
          api.get('/leads/${widget.leadId}/recommendation').catchError((_) => null),
          api.get('/compliance/consents', {'leadId': widget.leadId}).catchError((_) => null),
        ]),
        builder: (context, d, reload) {
          final detail = d[0] as Map;
          final lead = Map<String, dynamic>.from(detail['lead'] as Map);
          final timeline = detail['timeline'] as List? ?? [];
          final followUps = detail['followUps'] as List? ?? [];
          final rec = d[1] as Map?;
          final consent = d[2] as Map?;
          final closed = ['converted', 'lost', 'dnd'].contains(lead['status']);
          return RefreshIndicator(
            onRefresh: reload,
            child: ListView(padding: const EdgeInsets.all(14), children: [
              _Header(lead: lead, consent: consent, onChanged: _reload),
              const SizedBox(height: 12),
              if (rec != null && rec['closed'] != true) ...[_Suggestion(lead: lead, rec: Map<String, dynamic>.from(rec), onChanged: _reload), const SizedBox(height: 12)],
              _FollowUps(lead: lead, items: followUps, closed: closed, onChanged: _reload),
              const SizedBox(height: 12),
              _Timeline(items: timeline, onAddNote: () => _addNote(context, lead)),
              const SizedBox(height: 24),
            ]),
          );
        },
      ),
    );
  }

  Future<void> _addNote(BuildContext context, Map<String, dynamic> lead) async {
    final text = await _ask(context, 'Add a note', 'What happened?', maxLength: 2000);
    if (text == null || !context.mounted) return;
    try {
      await AppScope.of(context).session.api.post('/leads/${lead['id']}/notes', {'notes': text});
      if (context.mounted) showOk(context, 'Note added');
      _reload();
    } catch (e) { if (context.mounted) showError(context, e); }
  }
}

Future<String?> _ask(BuildContext context, String title, String hint, {int maxLength = 300, int minLength = 1}) {
  final c = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(title),
      content: TextField(controller: c, autofocus: true, maxLines: 3, minLines: 1, maxLength: maxLength, decoration: InputDecoration(hintText: hint)),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
        FilledButton(onPressed: () { if (c.text.trim().length >= minLength) Navigator.pop(ctx, c.text.trim()); }, child: const Text('Save')),
      ],
    ),
  );
}

class _Header extends StatelessWidget {
  const _Header({required this.lead, required this.consent, required this.onChanged});
  final Map<String, dynamic> lead;
  final Map? consent;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final suppression = consent?['suppression'] as Map?;
    final blocked = lead['status'] == 'dnd' || suppression != null;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('${lead['name']}', style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w700)),
          if ((lead['company'] ?? '').toString().isNotEmpty) Text('${lead['company']}${lead['city'] != null ? ', ${lead['city']}' : ''}', style: const TextStyle(color: Brand.muted)),
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: [statusPill(lead['status'] as String?), priorityPill(lead['priority'] as String?), if (lead['dealValue'] != null) Pill(inr(lead['dealValue']), color: Brand.ink)]),
          const SizedBox(height: 10),
          Text(phone(lead['phone']), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600, letterSpacing: 0.3)),
          Text('Owner: ${lead['assigneeName'] ?? 'Unassigned'}, ${lead['branchName'] ?? ''}', style: const TextStyle(color: Brand.muted, fontSize: 12.5)),
          const SizedBox(height: 12),
          if (blocked)
            _Notice(Icons.block, 'On Do Not Call${suppression?['reason'] != null ? ': ${suppression!['reason']}' : ''}. No one can call this number.', Brand.danger)
          else
            ListenableBuilder(
              listenable: s.calls,
              builder: (context, _) {
                final reason = s.calls.canDial ? (s.calls.agentPhoneSet ? '' : s.calls.dialBlockedReason) : s.calls.dialBlockedReason;
                return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  FilledButton.icon(
                    icon: const Icon(Icons.call),
                    label: const Text('Call'),
                    onPressed: reason.isEmpty && s.calls.live == null ? () => _dial(context) : null,
                  ),
                  if (reason.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text(reason, style: const TextStyle(fontSize: 12.5, color: Brand.muted))),
                  if (reason.isEmpty) const Padding(padding: EdgeInsets.only(top: 6), child: Text('Your phone rings first, then the customer. They see the central number.', style: TextStyle(fontSize: 12.5, color: Brand.muted))),
                ]);
              },
            ),
          const SizedBox(height: 10),
          Row(children: [
            Expanded(child: OutlinedButton(onPressed: () => _changeStatus(context), child: const Text('Change status'))),
            const SizedBox(width: 8),
            if (!blocked) Expanded(child: OutlinedButton(style: OutlinedButton.styleFrom(foregroundColor: Brand.danger), onPressed: () => _stopCalls(context), child: const Text('Stop calls'))),
          ]),
          if (consent != null) ...[
            const SizedBox(height: 10),
            Wrap(spacing: 6, runSpacing: 6, children: [
              for (final e in (consent!['purposes'] as Map).entries)
                Pill('${e.value}: ${switch ((consent!['state'] as Map)[e.key]) { 'granted' => 'Given', 'withdrawn' => 'Withdrawn', _ => 'Not recorded' }}',
                    color: switch ((consent!['state'] as Map)[e.key]) { 'granted' => Brand.good, 'withdrawn' => Brand.danger, _ => Brand.muted }),
            ]),
          ],
        ]),
      ),
    );
  }

  Future<void> _dial(BuildContext context) async {
    try {
      await AppScope.of(context).calls.dial(lead['id'] as String);
    } on ApiException catch (e) {
      if (context.mounted) showError(context, e);
      if (e.code == 'DND_BLOCKED' || e.code == 'LEAD_DND') onChanged();
    }
  }

  Future<void> _changeStatus(BuildContext context) async {
    final v = await showModalBottomSheet<String>(
      context: context,
      builder: (ctx) => SafeArea(child: ListView(shrinkWrap: true, children: [
        const ListTile(title: Text('Change status', style: TextStyle(fontWeight: FontWeight.w700))),
        for (final e in statusLabel.entries) ListTile(title: Text(e.value), trailing: lead['status'] == e.key ? const Icon(Icons.check) : null, onTap: () => Navigator.pop(ctx, e.key)),
      ])),
    );
    if (v == null || v == lead['status'] || !context.mounted) return;
    try {
      await AppScope.of(context).session.api.patch('/leads/${lead['id']}', {'status': v});
      if (context.mounted) showOk(context, 'Status changed to ${statusLabel[v]}');
      onChanged();
    } catch (e) { if (context.mounted) showError(context, e); }
  }

  Future<void> _stopCalls(BuildContext context) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Stop all calls to ${lead['name']}?'),
        content: const Text('The number goes on the Do Not Call list for every branch, for people and for ARIA. Only the Super Admin can take it off.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(style: FilledButton.styleFrom(backgroundColor: Brand.danger), onPressed: () => Navigator.pop(ctx, true), child: const Text('Add to Do Not Call')),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    try {
      await AppScope.of(context).session.api.post('/compliance/suppression', {'leadId': lead['id'], 'reason': 'Customer asked not to be called (recorded from the mobile app)'});
      if (context.mounted) showOk(context, 'Number added to Do Not Call');
      onChanged();
    } catch (e) { if (context.mounted) showError(context, e); }
  }
}

class _Notice extends StatelessWidget {
  const _Notice(this.icon, this.text, this.color);
  final IconData icon;
  final String text;
  final Color color;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(color: color.withValues(alpha: 0.08), borderRadius: BorderRadius.circular(8)),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Icon(icon, size: 18, color: color), const SizedBox(width: 8), Expanded(child: Text(text, style: TextStyle(color: color)))]),
      );
}

class _Suggestion extends StatefulWidget {
  const _Suggestion({required this.lead, required this.rec, required this.onChanged});
  final Map<String, dynamic> lead, rec;
  final VoidCallback onChanged;
  @override
  State<_Suggestion> createState() => _SuggestionState();
}

class _SuggestionState extends State<_Suggestion> {
  bool busy = false;
  Future<void> _decide(Map<String, dynamic> body) async {
    setState(() => busy = true);
    try {
      final r = await AppScope.of(context).session.api.post('/leads/${widget.lead['id']}/recommendation', body);
      if (mounted) showOk(context, r['decision'] == 'accept' ? 'Priority set to ${priorityLabel[r['priority']]}' : 'Kept ${priorityLabel[r['priority']]}. Your reason is saved.');
      widget.onChanged();
    } catch (e) { if (mounted) showError(context, e); } finally { if (mounted) setState(() => busy = false); }
  }

  @override
  Widget build(BuildContext context) {
    final rec = widget.rec;
    final differs = rec['priority'] != widget.lead['priority'];
    return Section(
      title: 'Suggested next step',
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Wrap(spacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
          priorityPill(rec['priority'] as String?),
          Pill(urgencyLabel[rec['urgency']] ?? '', color: rec['urgency'] == 'now' ? Brand.danger : Brand.line),
          Text('${rec['score']} points', style: const TextStyle(color: Brand.muted, fontSize: 12)),
        ]),
        const SizedBox(height: 8),
        Text('${rec['nextAction']}', style: const TextStyle(fontWeight: FontWeight.w600)),
        const SizedBox(height: 6),
        for (final r in (rec['reasons'] as List? ?? []))
          Padding(
            padding: const EdgeInsets.only(top: 3),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              SizedBox(width: 38, child: Text('${(r['points'] as num) > 0 ? '+' : ''}${r['points']}', style: TextStyle(fontWeight: FontWeight.w700, color: (r['points'] as num) >= 0 ? Brand.good : Brand.danger))),
              Expanded(child: Text('${r['text']}', style: const TextStyle(fontSize: 13))),
            ]),
          ),
        const SizedBox(height: 6),
        Text('${rec['limitations']}', style: const TextStyle(color: Brand.muted, fontSize: 11.5)),
        if (differs) ...[
          const SizedBox(height: 10),
          Row(children: [
            Expanded(child: FilledButton(onPressed: busy ? null : () => _decide({'decision': 'accept'}), child: Text('Set to ${priorityLabel[rec['priority']]}'))),
            const SizedBox(width: 8),
            Expanded(child: OutlinedButton(onPressed: busy ? null : () async {
              final why = await _ask(context, 'Why keep ${priorityLabel[widget.lead['priority']]}?', 'e.g. Budget is only approved next quarter', minLength: 5);
              if (why != null) await _decide({'decision': 'override', 'priority': widget.lead['priority'], 'reason': why});
            }, child: Text('Keep ${priorityLabel[widget.lead['priority']]}'))),
          ]),
        ],
      ]),
    );
  }
}

class _FollowUps extends StatelessWidget {
  const _FollowUps({required this.lead, required this.items, required this.closed, required this.onChanged});
  final Map<String, dynamic> lead;
  final List items;
  final bool closed;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final pending = items.where((f) => f['status'] == 'pending').toList();
    return Section(
      title: 'Follow-ups',
      padding: EdgeInsets.zero,
      action: closed ? null : TextButton.icon(icon: const Icon(Icons.add, size: 18), label: const Text('Schedule'), onPressed: () => _schedule(context)),
      child: pending.isEmpty
          ? Padding(padding: const EdgeInsets.fromLTRB(14, 0, 14, 14), child: Text(closed ? 'This lead is closed.' : 'None scheduled.', style: const TextStyle(color: Brand.muted)))
          : Column(children: [
              for (final f in pending)
                ListTile(
                  title: Text(f['purpose'] ?? 'Follow-up call'),
                  subtitle: Text(dateTime(f['scheduledAt'])),
                  trailing: f['isOverdue'] == true ? const Pill('Overdue', color: Brand.danger) : null,
                ),
            ]),
    );
  }

  Future<void> _schedule(BuildContext context) async {
    final now = DateTime.now();
    final day = await showDatePicker(context: context, firstDate: now, lastDate: now.add(const Duration(days: 180)), initialDate: now.add(const Duration(days: 1)));
    if (day == null || !context.mounted) return;
    final time = await showTimePicker(context: context, initialTime: const TimeOfDay(hour: 11, minute: 0));
    if (time == null || !context.mounted) return;
    final at = DateTime(day.year, day.month, day.day, time.hour, time.minute);
    final purpose = await _ask(context, 'What is the follow-up for?', 'e.g. Share the quotation', maxLength: 300);
    if (!context.mounted) return;
    try {
      await AppScope.of(context).session.api.post('/follow-ups', {'leadId': lead['id'], 'scheduledAt': at.toUtc().toIso8601String(), 'purpose': ?purpose});
      if (context.mounted) showOk(context, 'Follow-up scheduled for ${dateTime(at.toUtc().toIso8601String())}');
      onChanged();
    } catch (e) { if (context.mounted) showError(context, e); }
  }
}

const _typeLabel = {
  'outbound_call': 'Outgoing call', 'inbound_call': 'Incoming call', 'ai_call': 'ARIA call', 'note': 'Note', 'transfer': 'Transfer',
  'status_change': 'Update', 'follow_up': 'Follow-up', 'assignment': 'Assignment', 'import': 'Imported',
};

class _Timeline extends StatelessWidget {
  const _Timeline({required this.items, required this.onAddNote});
  final List items;
  final VoidCallback onAddNote;
  @override
  Widget build(BuildContext context) => Section(
        title: 'History',
        padding: EdgeInsets.zero,
        action: TextButton.icon(icon: const Icon(Icons.edit_note, size: 18), label: const Text('Add note'), onPressed: onAddNote),
        child: items.isEmpty
            ? const Padding(padding: EdgeInsets.fromLTRB(14, 0, 14, 14), child: Text('Nothing yet.', style: TextStyle(color: Brand.muted)))
            : Column(children: [
                for (final t in items)
                  ListTile(
                    isThreeLine: (t['notes'] ?? '').toString().isNotEmpty,
                    leading: Icon(_icon(t['type'] as String?), color: Brand.muted),
                    title: Text([_typeLabel[t['type']] ?? t['type'], if (t['disposition'] != null) dispositionLabel[t['disposition']] ?? t['disposition']].join(': ')),
                    subtitle: Text([dateTime(t['createdAt']), if (t['employeeName'] != null) t['employeeName'], if ((t['notes'] ?? '').toString().isNotEmpty) '\n${t['notes']}'].join(', ').replaceAll(', \n', '\n'), maxLines: 4, overflow: TextOverflow.ellipsis),
                    onTap: t['callId'] == null ? null : () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => CallDetailScreen(callId: t['callId'] as String))),
                  ),
              ]),
      );

  IconData _icon(String? type) => switch (type) {
        'outbound_call' => Icons.call_made,
        'inbound_call' => Icons.call_received,
        'transfer' => Icons.phone_forwarded,
        'note' => Icons.sticky_note_2_outlined,
        'ai_call' => Icons.smart_toy_outlined,
        _ => Icons.history,
      };
}
