// Leads the person can see (the server applies the same branch / team / own-lead scope as the web app).
import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../format.dart';
import '../theme.dart';
import '../widgets.dart';
import 'lead_detail_screen.dart';

class LeadsScreen extends StatefulWidget {
  const LeadsScreen({super.key});
  @override
  State<LeadsScreen> createState() => _LeadsScreenState();
}

class _LeadsScreenState extends State<LeadsScreen> {
  final _search = TextEditingController();
  Timer? _debounce;
  String? status;
  List<Map<String, dynamic>> items = [];
  Map<String, dynamic> counts = {};
  int total = 0, page = 1;
  bool loading = false;
  Object? error;

  @override
  void initState() { super.initState(); WidgetsBinding.instance.addPostFrameCallback((_) => load(reset: true)); }

  Future<void> load({bool reset = false}) async {
    if (loading) return;
    setState(() { loading = true; error = null; if (reset) page = 1; });
    try {
      final d = await AppScope.of(context).session.api.get('/leads', {'q': _search.text.trim(), 'status': status, 'page': page, 'pageSize': 30, 'sort': 'recent'});
      final got = [for (final l in d['items'] as List) Map<String, dynamic>.from(l as Map)];
      setState(() {
        items = reset ? got : [...items, ...got];
        total = d['total'] as int? ?? items.length;
        counts = Map<String, dynamic>.from(d['counts'] as Map? ?? {});
      });
    } catch (e) {
      setState(() => error = e);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  void dispose() { _debounce?.cancel(); _search.dispose(); super.dispose(); }

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 6),
        child: TextField(
          controller: _search,
          textInputAction: TextInputAction.search,
          decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Search name, phone or company'),
          onChanged: (_) { _debounce?.cancel(); _debounce = Timer(const Duration(milliseconds: 350), () => load(reset: true)); },
        ),
      ),
      SizedBox(
        height: 44,
        child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 10), children: [
          for (final s in [null, 'new', 'contacted', 'interested', 'follow_up', 'converted', 'lost', 'dnd'])
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              child: ChoiceChip(
                label: Text(s == null ? 'All' : '${statusLabel[s]} ${counts[s] ?? ''}'.trim()),
                selected: status == s,
                onSelected: (_) { setState(() => status = s); load(reset: true); },
              ),
            ),
        ]),
      ),
      Expanded(
        child: error != null && items.isEmpty
            ? Center(child: ErrorRetry(error!, () => load(reset: true)))
            : RefreshIndicator(
                onRefresh: () => load(reset: true),
                child: items.isEmpty && !loading
                    ? ListView(children: const [EmptyNote('No leads here', body: 'Try another filter, or ask your team leader to assign leads to you.')])
                    : ListView.separated(
                        itemCount: items.length + (items.length < total ? 1 : 0),
                        separatorBuilder: (_, _) => const Divider(height: 1),
                        itemBuilder: (context, i) {
                          if (i >= items.length) {
                            if (!loading) { page++; load(); }
                            return const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator()));
                          }
                          final l = items[i];
                          return ListTile(
                            tileColor: Colors.white,
                            title: Text('${l['name']}', style: const TextStyle(fontWeight: FontWeight.w600)),
                            subtitle: Text([l['company'], phone(l['phone'])].where((x) => x != null && '$x'.isNotEmpty).join(', '), maxLines: 1, overflow: TextOverflow.ellipsis),
                            trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
                              statusPill(l['status'] as String?),
                              const SizedBox(height: 4),
                              Text(l['nextFollowUpAt'] != null ? 'Follow-up ${relative(l['nextFollowUpAt'])}' : 'Called ${relative(l['lastCallAt'])}', style: const TextStyle(fontSize: 11.5, color: Brand.muted)),
                            ]),
                            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => LeadDetailScreen(leadId: l['id'] as String))).then((_) => load(reset: true)),
                          );
                        },
                      ),
              ),
      ),
    ]);
  }
}
