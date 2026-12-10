// Call history the person can see (employees: their own calls).
import 'package:material_ui/material_ui.dart';

import '../format.dart';
import '../theme.dart';
import '../widgets.dart';
import 'call_detail_screen.dart';

class CallsScreen extends StatefulWidget {
  const CallsScreen({super.key});
  @override
  State<CallsScreen> createState() => _CallsScreenState();
}

class _CallsScreenState extends State<CallsScreen> {
  String? direction;
  Key _key = UniqueKey();

  @override
  Widget build(BuildContext context) {
    final api = AppScope.of(context).session.api;
    return Column(children: [
      SizedBox(
        height: 52,
        child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.fromLTRB(10, 8, 10, 4), children: [
          for (final r in const [(null, 'All'), ('outbound', 'Outgoing'), ('inbound', 'Incoming')])
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              child: ChoiceChip(label: Text(r.$2), selected: direction == r.$1, onSelected: (_) => setState(() { direction = r.$1; _key = UniqueKey(); })),
            ),
        ]),
      ),
      Expanded(
        child: Loader<Map>(
          key: _key,
          load: () async => await api.get('/calls', {'direction': direction, 'pageSize': 50}) as Map,
          builder: (context, d, reload) {
            final items = [for (final c in d['items'] as List) Map<String, dynamic>.from(c as Map)];
            return RefreshIndicator(
              onRefresh: reload,
              child: items.isEmpty
                  ? ListView(children: const [EmptyNote('No calls yet', icon: Icons.call_outlined)])
                  : ListView.separated(
                      itemCount: items.length,
                      separatorBuilder: (_, _) => const Divider(height: 1),
                      itemBuilder: (context, i) => CallTile(items[i]),
                    ),
            );
          },
        ),
      ),
    ]);
  }
}

class CallTile extends StatelessWidget {
  const CallTile(this.c, {super.key});
  final Map<String, dynamic> c;
  @override
  Widget build(BuildContext context) {
    final inbound = c['direction'] == 'inbound';
    final missed = ['missed', 'failed', 'busy', 'canceled'].contains(c['status']);
    final owed = c['dispositionStatus'] == 'awaiting_disposition';
    return ListTile(
      tileColor: Colors.white,
      leading: Icon(inbound ? Icons.call_received : Icons.call_made, color: missed ? Brand.danger : Brand.line),
      title: Text('${c['leadName'] ?? phone(c['customerPhone'])}', style: const TextStyle(fontWeight: FontWeight.w600)),
      subtitle: Text([
        dateTime(c['startedAt']),
        missed ? callStatusLabel[c['status']] : duration(c['durationSec']),
        if (c['disposition'] != null) dispositionLabel[c['disposition']] ?? c['disposition'],
      ].where((x) => x != null && '$x'.isNotEmpty).join(', ')),
      trailing: owed ? const Pill('Outcome needed', color: Brand.warn) : null,
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => CallDetailScreen(callId: c['id'] as String))),
    );
  }
}
