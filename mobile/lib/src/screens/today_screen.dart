// My day: today's numbers and the follow-ups to call first (overdue, then due today).
import 'package:material_ui/material_ui.dart';

import '../format.dart';
import '../theme.dart';
import '../widgets.dart';
import 'lead_detail_screen.dart';

class TodayScreen extends StatelessWidget {
  const TodayScreen({super.key, required this.onOpenTab});
  final void Function(int tab) onOpenTab;

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final offset = DateTime.now().timeZoneOffset.inMinutes;
    return Loader<List<dynamic>>(
      load: () => Future.wait([
        s.session.api.get('/dashboard', {'tz': offset}),
        s.session.api.get('/follow-ups', {'status': 'pending', 'range': 'overdue', 'pageSize': 20}),
        s.session.api.get('/follow-ups', {'status': 'pending', 'range': 'today', 'pageSize': 20}),
      ]),
      builder: (context, d, reload) {
        final dash = d[0] as Map;
        final calls = dash['calls'] as Map? ?? {};
        final fu = dash['followUps'] as Map? ?? {};
        final due = [...(d[1]['items'] as List), ...(d[2]['items'] as List)];
        return RefreshIndicator(
          onRefresh: reload,
          child: ListView(padding: const EdgeInsets.all(14), children: [
            Text('Hello, ${s.session.firstName}', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text(s.session.role == 'employee' ? 'Your calls and follow-ups today.' : 'Today across what you can see.', style: const TextStyle(color: Brand.muted)),
            const SizedBox(height: 14),
            GridView.count(
              crossAxisCount: 2, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 10, crossAxisSpacing: 10, childAspectRatio: 1.9,
              children: [
                _Stat('Calls today', '${calls['total'] ?? 0}', '${calls['answered'] ?? 0} answered'),
                _Stat('Talk time', duration(calls['talkSec']), 'avg ${duration(calls['avgDurationSec'])}'),
                _Stat('Overdue follow-ups', '${fu['overdue'] ?? 0}', 'call these first', alert: (fu['overdue'] ?? 0) > 0, onTap: () => onOpenTab(2)),
                _Stat('Call quality', calls['qaAvg'] == null ? '—' : '${calls['qaAvg']}', '${calls['qaCount'] ?? 0} scored calls'),
              ],
            ),
            const SizedBox(height: 16),
            Section(
              title: 'Call next',
              action: TextButton(onPressed: () => onOpenTab(2), child: const Text('All follow-ups')),
              padding: EdgeInsets.zero,
              child: due.isEmpty
                  ? const EmptyNote('Nothing due right now', body: 'Overdue and today\'s follow-ups appear here.', icon: Icons.check_circle_outline)
                  : Column(children: [for (final f in due.take(10)) _FollowUpTile(Map<String, dynamic>.from(f as Map), onChanged: reload)]),
            ),
          ]),
        );
      },
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat(this.label, this.value, this.sub, {this.alert = false, this.onTap});
  final String label, value, sub;
  final bool alert;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => Card(
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
              Text(label, style: const TextStyle(color: Brand.muted, fontSize: 12.5)),
              const SizedBox(height: 2),
              Text(value, style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: alert ? Brand.danger : Brand.ink)),
              Text(sub, style: const TextStyle(color: Brand.muted, fontSize: 11.5)),
            ]),
          ),
        ),
      );
}

class _FollowUpTile extends StatelessWidget {
  const _FollowUpTile(this.f, {required this.onChanged});
  final Map<String, dynamic> f;
  final Future<void> Function() onChanged;
  @override
  Widget build(BuildContext context) {
    final lead = f['lead'] as Map? ?? {};
    return ListTile(
      title: Text('${lead['name'] ?? 'Lead'}', style: const TextStyle(fontWeight: FontWeight.w600)),
      subtitle: Text([f['purpose'], dateTime(f['scheduledAt'])].where((x) => x != null && '$x'.isNotEmpty).join(', ')),
      trailing: f['isOverdue'] == true ? const Pill('Overdue', color: Brand.danger) : const Pill('Today', color: Brand.warn),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => LeadDetailScreen(leadId: f['leadId'] as String))).then((_) => onChanged()),
    );
  }
}
