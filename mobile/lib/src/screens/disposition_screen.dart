// Rule 8 on the phone: after a call ends, its outcome must be saved before anything else. This screen cannot be
// dismissed (the back button does nothing), and the server refuses new calls until it is saved anyway.
// The AI wrap-up suggestion is advice only: nothing is saved until the employee presses Save.
import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../format.dart';
import '../theme.dart';
import '../widgets.dart';

class DispositionScreen extends StatefulWidget {
  const DispositionScreen({super.key, required this.call});
  final Map<String, dynamic> call;
  @override
  State<DispositionScreen> createState() => _DispositionScreenState();
}

class _DispositionScreenState extends State<DispositionScreen> {
  String? value;
  final notes = TextEditingController();
  final purpose = TextEditingController();
  DateTime? followUpAt;
  bool busy = false;
  String? error;
  Map<String, dynamic>? copilot; // { status, suggestion }
  String? copilotAction; // applied | dismissed
  Timer? _poll;
  int _tries = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _loadCopilot());
  }

  /// The suggestion appears once the recording has been reviewed; check for up to about a minute.
  Future<void> _loadCopilot() async {
    try {
      final d = await AppScope.of(context).session.api.get('/calls/${widget.call['id']}/copilot');
      if (!mounted) return;
      setState(() => copilot = Map<String, dynamic>.from(d as Map));
      final st = d['status'];
      if ((st == 'none' || st == 'pending' || st == 'processing') && d['aiEnabled'] == true && _tries++ < 12) {
        _poll = Timer(const Duration(seconds: 5), _loadCopilot);
      }
    } catch (_) {/* the form works without it */}
  }

  @override
  void dispose() { _poll?.cancel(); notes.dispose(); purpose.dispose(); super.dispose(); }

  Map<String, dynamic>? _def(String? v) {
    for (final d in AppScope.of(context).calls.dispositions) {
      if (d['value'] == v) return d;
    }
    return null;
  }

  void _apply(Map s) {
    setState(() {
      value = s['disposition'] as String?;
      if ((s['nextAction'] ?? '').toString().isNotEmpty && notes.text.isEmpty) notes.text = '${s['nextAction']}';
      final f = s['followUp'] as Map?;
      if (f != null) {
        followUpAt = parseTime(f['at']);
        if (f['purpose'] != null) purpose.text = '${f['purpose']}';
      }
      copilotAction = 'applied';
    });
  }

  Future<void> _pickTime() async {
    final now = DateTime.now();
    final day = await showDatePicker(context: context, firstDate: now, lastDate: now.add(const Duration(days: 90)), initialDate: followUpAt ?? now.add(const Duration(days: 1)));
    if (day == null || !mounted) return;
    final t = await showTimePicker(context: context, initialTime: followUpAt != null ? TimeOfDay.fromDateTime(followUpAt!) : const TimeOfDay(hour: 11, minute: 0));
    if (t == null) return;
    setState(() => followUpAt = DateTime(day.year, day.month, day.day, t.hour, t.minute));
  }

  Future<void> _save() async {
    final def = _def(value);
    if (def == null) { setState(() => error = 'Choose what happened on the call'); return; }
    if (def['requiresFollowUp'] == true && followUpAt == null) { setState(() => error = 'A callback needs a time. Choose when to call back.'); return; }
    setState(() { busy = true; error = null; });
    try {
      await AppScope.of(context).calls.submitDisposition(widget.call['id'] as String, {
        'disposition': value,
        if (notes.text.trim().isNotEmpty) 'notes': notes.text.trim(),
        if (followUpAt != null) 'followUpAt': followUpAt!.toUtc().toIso8601String(),
        if (followUpAt != null && purpose.text.trim().isNotEmpty) 'followUpPurpose': purpose.text.trim(),
        if (copilot?['status'] == 'ready') 'copilotAction': copilotAction ?? 'ignored',
      });
      if (mounted) Navigator.of(context).pop();
    } catch (e) {
      setState(() { busy = false; error = '$e'; });
    }
  }

  @override
  Widget build(BuildContext context) {
    final call = widget.call;
    final list = AppScope.of(context).calls.dispositions;
    final def = _def(value);
    final closedOutcome = ['lost', 'dnd', 'converted'].contains(def?['leadStatus']);
    return PopScope(
      canPop: false,
      child: Scaffold(
        appBar: AppBar(automaticallyImplyLeading: false, title: const Text('How did the call go?')),
        body: ListView(padding: const EdgeInsets.all(14), children: [
          Card(
            child: ListTile(
              title: Text('${call['leadName'] ?? phone(call['customerPhone'])}', style: const TextStyle(fontWeight: FontWeight.w700)),
              subtitle: Text('${call['direction'] == 'inbound' ? 'Incoming' : 'Outgoing'} call, ${duration(call['durationSec'])}, ${dateTime(call['startedAt'])}'),
            ),
          ),
          const SizedBox(height: 12),
          _CopilotCard(copilot: copilot, action: copilotAction, onUse: _apply, onDismiss: () => setState(() => copilotAction = 'dismissed')),
          const Text('Outcome', style: TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final d in list)
              ChoiceChip(
                label: Text('${d['label']}'),
                selected: value == d['value'],
                onSelected: (_) => setState(() { value = d['value'] as String; error = null; }),
              ),
          ]),
          const SizedBox(height: 14),
          TextField(controller: notes, maxLines: 4, minLines: 2, maxLength: 2000, decoration: const InputDecoration(labelText: 'Notes for the CRM', hintText: 'What was agreed, what the customer needs')),
          if (def != null && !closedOutcome) ...[
            const SizedBox(height: 4),
            Text(def['requiresFollowUp'] == true ? 'Call back (required)' : 'Follow-up call (optional)', style: const TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            OutlinedButton.icon(
              icon: const Icon(Icons.event),
              label: Text(followUpAt == null ? 'Choose a time' : dateTime(followUpAt!.toUtc().toIso8601String())),
              onPressed: _pickTime,
            ),
            if (followUpAt != null) ...[
              const SizedBox(height: 8),
              TextField(controller: purpose, maxLength: 200, decoration: const InputDecoration(labelText: 'What the follow-up is for')),
              TextButton(onPressed: () => setState(() => followUpAt = null), child: const Text('No follow-up')),
            ],
          ],
          if (error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(error!, style: const TextStyle(color: Brand.danger))),
          const SizedBox(height: 16),
          FilledButton(onPressed: busy ? null : _save, child: busy ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : const Text('Save outcome')),
          const SizedBox(height: 8),
          const Text('You can place your next call after saving. This updates the lead, its history and follow-ups.', style: TextStyle(color: Brand.muted, fontSize: 12)),
        ]),
      ),
    );
  }
}

class _CopilotCard extends StatelessWidget {
  const _CopilotCard({required this.copilot, required this.action, required this.onUse, required this.onDismiss});
  final Map<String, dynamic>? copilot;
  final String? action;
  final void Function(Map s) onUse;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final c = copilot;
    if (c == null || c['aiEnabled'] != true || action == 'dismissed') return const SizedBox.shrink();
    final s = c['suggestion'] as Map?;
    Widget body;
    if (c['status'] == 'ready' && s != null) {
      body = Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Suggested outcome: ${dispositionLabel[s['disposition']] ?? s['disposition']}', style: const TextStyle(fontWeight: FontWeight.w700)),
        if (s['intent'] != null) Text('Customer wants: ${s['intent']}'),
        if ((s['objections'] as List?)?.isNotEmpty == true) Text('Objections: ${(s['objections'] as List).join('; ')}'),
        if (s['nextAction'] != null) Text('Next step: ${s['nextAction']}'),
        for (final e in (s['evidence'] as List? ?? []))
          Padding(padding: const EdgeInsets.only(top: 4), child: Text('"${e['quote']}"${e['verified'] == true ? '' : ' (not found in the transcript)'}', style: const TextStyle(fontStyle: FontStyle.italic, fontSize: 12.5, color: Brand.muted))),
        if (s['confidence'] != null) Text('The AI\'s own confidence estimate: ${s['confidence']}', style: const TextStyle(fontSize: 11.5, color: Brand.muted)),
        const SizedBox(height: 8),
        Row(children: [
          FilledButton.tonal(onPressed: action == 'applied' ? null : () => onUse(s), child: Text(action == 'applied' ? 'Suggestion used' : 'Use suggestion')),
          const SizedBox(width: 8),
          TextButton(onPressed: onDismiss, child: const Text('Dismiss')),
        ]),
      ]);
    } else if (c['status'] == 'failed') {
      body = const Text('The AI could not suggest an outcome for this call. Fill in the form as usual.', style: TextStyle(color: Brand.muted));
    } else if (c['status'] == 'skipped') {
      return const SizedBox.shrink();
    } else {
      body = const Row(children: [SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)), SizedBox(width: 10), Expanded(child: Text('Listening to the recording for a suggested outcome…', style: TextStyle(color: Brand.muted)))]);
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Card(
        color: const Color(0xFFF1F3FE),
        child: Padding(padding: const EdgeInsets.all(12), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Icon(Icons.auto_awesome, color: Brand.line, size: 20),
          const SizedBox(width: 10),
          Expanded(child: body),
        ])),
      ),
    );
  }
}
