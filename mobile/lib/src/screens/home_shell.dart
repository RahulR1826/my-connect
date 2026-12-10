// The signed-in frame: four tabs, the availability switch, and the two things that must interrupt anything else:
// a call in progress (or ringing this person's phone) and a disposition the server is still waiting for (Rule 8).
import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../format.dart';
import '../theme.dart';
import '../widgets.dart';
import 'call_screen.dart';
import 'calls_screen.dart';
import 'disposition_screen.dart';
import 'follow_ups_screen.dart';
import 'leads_screen.dart';
import 'today_screen.dart';

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});
  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> with WidgetsBindingObserver {
  int tab = 0;
  bool _dispositionOpen = false;
  bool _callOpen = false;
  StreamSubscription<Map<String, dynamic>>? _fg;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final s = AppScope.of(context);
      s.calls.addListener(_onCalls);
      s.calls.start().catchError((e) { if (mounted) showError(context, e); });
      s.push.register();
      _fg = s.push.foreground.stream.listen((m) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${m['title'] ?? 'MY CONNECT'}: ${m['body'] ?? ''}')));
      });
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Back in the app: the call may have ended while it was in the background, so re-check what is owed.
    if (state == AppLifecycleState.resumed) AppScope.of(context).calls.refresh().catchError((_) {});
  }

  void _onCalls() {
    if (!mounted) return;
    final c = AppScope.of(context).calls;
    if (c.pending.isNotEmpty && !_dispositionOpen) {
      _dispositionOpen = true;
      Navigator.of(context).push(MaterialPageRoute(fullscreenDialog: true, builder: (_) => DispositionScreen(call: c.pending.first)))
          .whenComplete(() => _dispositionOpen = false);
    } else if ((c.live != null && c.stage != 'ended' || c.incoming != null) && !_callOpen && c.pending.isEmpty) {
      _callOpen = true;
      Navigator.of(context).push(MaterialPageRoute(builder: (_) => const CallScreen())).whenComplete(() => _callOpen = false);
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _fg?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final pages = [TodayScreen(onOpenTab: (i) => setState(() => tab = i)), const LeadsScreen(), const FollowUpsScreen(), const CallsScreen()];
    return Scaffold(
      appBar: AppBar(
        title: Text(const ['My day', 'Leads', 'Follow-ups', 'Calls'][tab]),
        actions: [const _StatusSwitch(), _ProfileMenu(onSignOut: () async { await s.push.unregister(); s.calls.stop(); await s.session.signOut(); })],
      ),
      body: ListenableBuilder(
        listenable: s.calls,
        builder: (context, _) => Column(children: [
          if (s.calls.provider != null && !s.calls.connected) const _Strip('Reconnecting for live call updates…', Brand.warn),
          if (s.calls.provider?['name'] == 'simulator') const _Strip('Simulator mode: place calls from the web app. Leads, follow-ups and outcomes work here.', Brand.muted),
          Expanded(child: IndexedStack(index: tab, children: pages)),
        ]),
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: tab,
        onDestinationSelected: (i) => setState(() => tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.today_outlined), selectedIcon: Icon(Icons.today), label: 'My day'),
          NavigationDestination(icon: Icon(Icons.people_outline), selectedIcon: Icon(Icons.people), label: 'Leads'),
          NavigationDestination(icon: Icon(Icons.event_note_outlined), selectedIcon: Icon(Icons.event_note), label: 'Follow-ups'),
          NavigationDestination(icon: Icon(Icons.call_outlined), selectedIcon: Icon(Icons.call), label: 'Calls'),
        ],
      ),
    );
  }
}

class _Strip extends StatelessWidget {
  const _Strip(this.text, this.color);
  final String text;
  final Color color;
  @override
  Widget build(BuildContext context) => Container(
        width: double.infinity,
        color: color.withValues(alpha: 0.1),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
        child: Text(text, style: TextStyle(color: color, fontSize: 12.5)),
      );
}

class _StatusSwitch extends StatelessWidget {
  const _StatusSwitch();
  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    return ListenableBuilder(
      listenable: s.session,
      builder: (context, _) {
        final st = s.session.user?['agentStatus'] as String? ?? 'offline';
        final color = switch (st) { 'available' => Brand.good, 'break' => Brand.warn, 'offline' => Brand.muted, _ => Brand.line };
        final settable = ['available', 'break', 'offline'].contains(st);
        return PopupMenuButton<String>(
          tooltip: 'Your status',
          enabled: settable,
          onSelected: (v) => s.calls.setStatus(v).catchError((e) { if (context.mounted) showError(context, e); }),
          itemBuilder: (_) => [for (final v in ['available', 'break', 'offline']) PopupMenuItem(value: v, child: Text(agentLabel[v]!))],
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6),
            child: Row(children: [
              Icon(Icons.circle, size: 10, color: color),
              const SizedBox(width: 5),
              Text(agentLabel[st] ?? st, style: const TextStyle(fontSize: 13)),
              if (settable) const Icon(Icons.arrow_drop_down, size: 18),
            ]),
          ),
        );
      },
    );
  }
}

class _ProfileMenu extends StatelessWidget {
  const _ProfileMenu({required this.onSignOut});
  final Future<void> Function() onSignOut;
  @override
  Widget build(BuildContext context) {
    final u = AppScope.of(context).session.user ?? {};
    final branch = u['branch'] is Map ? (u['branch'] as Map)['name'] : null;
    return PopupMenuButton<String>(
      tooltip: 'Account',
      icon: const Icon(Icons.account_circle_outlined),
      onSelected: (v) async { if (v == 'out') await onSignOut(); },
      itemBuilder: (_) => [
        PopupMenuItem(enabled: false, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('${u['name'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700, color: Brand.ink)),
          Text([roleLabel[u['role']], 'Ext ${u['extension'] ?? '-'}', ?branch].join(', '), style: const TextStyle(fontSize: 12, color: Brand.muted)),
        ])),
        const PopupMenuDivider(),
        const PopupMenuItem(value: 'out', child: Text('Sign out')),
      ],
    );
  }
}
