// Follow-ups: overdue first, then today, then upcoming. Mark one done, or move it.
import 'package:material_ui/material_ui.dart';

import '../format.dart';
import '../theme.dart';
import '../widgets.dart';
import 'lead_detail_screen.dart';

class FollowUpsScreen extends StatefulWidget {
  const FollowUpsScreen({super.key});
  @override
  State<FollowUpsScreen> createState() => _FollowUpsScreenState();
}

class _FollowUpsScreenState extends State<FollowUpsScreen> {
  String range = 'overdue';
  Key _key = UniqueKey();

  void _reload() => setState(() => _key = UniqueKey());

  @override
  Widget build(BuildContext context) {
    final api = AppScope.of(context).session.api;
    return Column(children: [
      SizedBox(
        height: 52,
        child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.fromLTRB(10, 8, 10, 4), children: [
          for (final r in const [('overdue', 'Overdue'), ('today', 'Today'), ('upcoming', 'Upcoming'), ('done', 'Done')])
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              child: ChoiceChip(label: Text(r.$2), selected: range == r.$1, onSelected: (_) { setState(() => range = r.$1); _reload(); }),
            ),
        ]),
      ),
      Expanded(
        child: Loader<Map>(
          key: _key,
          load: () async => await api.get('/follow-ups', range == 'done'
              ? {'status': 'completed', 'pageSize': 50}
              : {'status': 'pending', 'range': range, 'pageSize': 50}) as Map,
          builder: (context, d, reload) {
            final items = [for (final f in d['items'] as List) Map<String, dynamic>.from(f as Map)];
            return RefreshIndicator(
              onRefresh: reload,
              child: items.isEmpty
                  ? ListView(children: [EmptyNote(range == 'overdue' ? 'Nothing overdue' : 'No follow-ups here', icon: Icons.check_circle_outline)])
                  : ListView.separated(
                      itemCount: items.length,
                      separatorBuilder: (_, _) => const Divider(height: 1),
                      itemBuilder: (context, i) => _Tile(items[i], onChanged: reload),
                    ),
            );
          },
        ),
      ),
    ]);
  }
}

class _Tile extends StatelessWidget {
  const _Tile(this.f, {required this.onChanged});
  final Map<String, dynamic> f;
  final Future<void> Function() onChanged;

  Future<void> _patch(BuildContext context, Map<String, dynamic> body, String ok) async {
    try {
      await AppScope.of(context).session.api.patch('/follow-ups/${f['id']}', body);
      if (context.mounted) showOk(context, ok);
      await onChanged();
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _complete(BuildContext context) async {
    final outcome = TextEditingController();
    final go = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Mark follow-up done'),
        content: TextField(controller: outcome, maxLength: 500, decoration: const InputDecoration(labelText: 'What happened (optional)')),
        actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Mark done'))],
      ),
    );
    if (go == true && context.mounted) {
      await _patch(context, {'status': 'completed', if (outcome.text.trim().isNotEmpty) 'outcome': outcome.text.trim()}, 'Follow-up marked done');
    }
    outcome.dispose();
  }

  Future<void> _move(BuildContext context) async {
    final now = DateTime.now();
    final current = parseTime(f['scheduledAt']) ?? now;
    final day = await showDatePicker(context: context, firstDate: now, lastDate: now.add(const Duration(days: 180)), initialDate: current.isBefore(now) ? now : current);
    if (day == null || !context.mounted) return;
    final t = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(current));
    if (t == null || !context.mounted) return;
    final at = DateTime(day.year, day.month, day.day, t.hour, t.minute);
    await _patch(context, {'scheduledAt': at.toUtc().toIso8601String()}, 'Follow-up moved to ${dateTime(at.toUtc().toIso8601String())}');
  }

  @override
  Widget build(BuildContext context) {
    final lead = f['lead'] as Map? ?? {};
    final pending = f['status'] == 'pending';
    return ListTile(
      tileColor: Colors.white,
      title: Text('${lead['name'] ?? 'Lead'}', style: const TextStyle(fontWeight: FontWeight.w600)),
      subtitle: Text([dateTime(f['scheduledAt']), f['purpose'], lead['company']].where((x) => x != null && '$x'.isNotEmpty).join(', '), maxLines: 2, overflow: TextOverflow.ellipsis),
      leading: Icon(f['isOverdue'] == true ? Icons.warning_amber_rounded : (pending ? Icons.schedule : Icons.check_circle), color: f['isOverdue'] == true ? Brand.danger : (pending ? Brand.warn : Brand.good)),
      trailing: pending
          ? PopupMenuButton<String>(
              onSelected: (v) => v == 'done' ? _complete(context) : _move(context),
              itemBuilder: (_) => const [PopupMenuItem(value: 'done', child: Text('Mark done')), PopupMenuItem(value: 'move', child: Text('Move'))],
            )
          : null,
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => LeadDetailScreen(leadId: f['leadId'] as String))).then((_) => onChanged()),
    );
  }
}
