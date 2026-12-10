// One call: what was saved, and the AI summary and QA feedback when there is one.
// The transcript and recording stay in the web app for administrators (Rules 6–7); the phone never shows them.
import 'package:material_ui/material_ui.dart';

import '../format.dart';
import '../theme.dart';
import '../widgets.dart';

class CallDetailScreen extends StatelessWidget {
  const CallDetailScreen({super.key, required this.callId});
  final String callId;

  @override
  Widget build(BuildContext context) {
    final api = AppScope.of(context).session.api;
    return Scaffold(
      appBar: AppBar(title: const Text('Call')),
      body: Loader<List<dynamic>>(
        load: () => Future.wait([api.get('/calls/$callId'), api.get('/calls/$callId/insights').catchError((_) => null)]),
        builder: (context, d, reload) {
          final c = Map<String, dynamic>.from(d[0]['call'] as Map);
          final ins = d[1] is Map ? d[1] as Map : null;
          final qa = ins?['qa'] as Map?;
          return RefreshIndicator(
            onRefresh: reload,
            child: ListView(padding: const EdgeInsets.all(14), children: [
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${c['leadName'] ?? phone(c['customerPhone'])}', style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w700)),
                    if (c['leadCompany'] != null) Text('${c['leadCompany']}', style: const TextStyle(color: Brand.muted)),
                    const SizedBox(height: 10),
                    _Row('When', dateTime(c['startedAt'])),
                    _Row('Direction', c['direction'] == 'inbound' ? 'Incoming' : 'Outgoing'),
                    _Row('Result', callStatusLabel[c['status']] ?? '${c['status']}'),
                    _Row('Talk time', duration(c['durationSec'])),
                    if (c['employeeName'] != null) _Row('Handled by', '${c['employeeName']}'),
                    _Row('Outcome', c['disposition'] != null ? (dispositionLabel[c['disposition']] ?? '${c['disposition']}') : (c['dispositionStatus'] == 'awaiting_disposition' ? 'Not saved yet' : '—')),
                    if ((c['dispositionNotes'] ?? '').toString().isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Text('${c['dispositionNotes']}')),
                  ]),
                ),
              ),
              if (ins != null && (ins['summary'] != null || qa != null)) ...[
                const SizedBox(height: 12),
                Section(
                  title: 'AI review',
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    if (ins['summary'] != null) Text('${ins['summary']}'),
                    if (ins['sentiment'] != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text('Customer mood: ${ins['sentiment']}', style: const TextStyle(color: Brand.muted))),
                    if (qa != null && qa['status'] == 'done') ...[
                      const SizedBox(height: 12),
                      Text('Quality score: ${qa['score'] ?? '—'} / 100', style: const TextStyle(fontWeight: FontWeight.w700)),
                      if ((qa['review'] as Map?)?['status'] == 'confirmed' || (qa['review'] as Map?)?['status'] == 'overridden')
                        const Text('Checked by a supervisor', style: TextStyle(color: Brand.muted, fontSize: 12)),
                      for (final ch in (qa['checks'] as List? ?? []))
                        ListTile(
                          dense: true, contentPadding: EdgeInsets.zero,
                          leading: Icon(ch['result'] == 'pass' ? Icons.check_circle : (ch['result'] == 'fail' ? Icons.cancel : Icons.remove_circle_outline),
                              color: ch['result'] == 'pass' ? Brand.good : (ch['result'] == 'fail' ? Brand.danger : Brand.muted), size: 20),
                          title: Text('${ch['label']}'),
                          subtitle: ch['note'] != null ? Text('${ch['note']}') : null,
                        ),
                      if (qa['coaching'] != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text('Coaching: ${qa['coaching']}')),
                    ] else if (qa != null && (qa['status'] == 'pending' || qa['status'] == 'processing'))
                      const Padding(padding: EdgeInsets.only(top: 8), child: Text('The quality review is still running.', style: TextStyle(color: Brand.muted)))
                    else if (qa != null && qa['coaching'] != null)
                      Padding(padding: const EdgeInsets.only(top: 8), child: Text('${qa['coaching']}', style: const TextStyle(color: Brand.muted))),
                    const SizedBox(height: 8),
                    const Text('Written by AI from the call recording. It can be wrong.', style: TextStyle(color: Brand.muted, fontSize: 11.5)),
                  ]),
                ),
              ],
            ]),
          );
        },
      ),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row(this.label, this.value);
  final String label, value;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 100, child: Text(label, style: const TextStyle(color: Brand.muted))),
          Expanded(child: Text(value)),
        ]),
      );
}
