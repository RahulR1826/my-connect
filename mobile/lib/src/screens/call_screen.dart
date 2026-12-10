// The call in progress. With Exotel the audio is an ordinary phone call on this handset (the employee's own mobile
// rings first, then the customer), so this screen shows who is on the line, how long it has run, and ends it.
// It closes itself when the call ends; the outcome form then opens on top of everything (Rule 8).
import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../format.dart';
import '../theme.dart';
import '../widgets.dart';

class CallScreen extends StatefulWidget {
  const CallScreen({super.key});
  @override
  State<CallScreen> createState() => _CallScreenState();
}

class _CallScreenState extends State<CallScreen> {
  Timer? _tick;
  bool hangingUp = false;
  bool _closing = false;

  @override
  void initState() {
    super.initState();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) { if (mounted) setState(() {}); });
  }

  @override
  void dispose() { _tick?.cancel(); super.dispose(); }

  void _closeSoon() {
    if (_closing) return;
    _closing = true;
    Future.delayed(const Duration(milliseconds: 1200), () {
      if (!mounted) return;
      AppScope.of(context).calls.clearEnded();
      Navigator.of(context).maybePop();
    });
  }

  Future<void> _hangup() async {
    setState(() => hangingUp = true);
    try {
      await AppScope.of(context).calls.hangup();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => hangingUp = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final calls = AppScope.of(context).calls;
    return ListenableBuilder(
      listenable: calls,
      builder: (context, _) {
        final call = calls.live ?? calls.incoming;
        final ended = call == null || calls.stage == 'ended';
        if (ended) WidgetsBinding.instance.addPostFrameCallback((_) => _closeSoon());
        final isIncoming = calls.live == null && calls.incoming != null;
        final answeredAt = parseTime(call?['answeredAt']);
        final String title;
        final String detail;
        if (ended) {
          title = 'Call ended';
          detail = call?['durationSec'] != null ? duration(call!['durationSec']) : '';
        } else if (isIncoming) {
          title = 'Incoming call';
          detail = 'Answer it on your phone. The customer called ${phone(call['centralNumber'])}.';
        } else if (calls.stage == 'connected') {
          title = 'Connected';
          detail = answeredAt == null ? '' : duration(DateTime.now().difference(answeredAt).inSeconds);
        } else {
          title = 'Calling your phone…';
          detail = 'Answer it, and we connect you to the customer.';
        }
        return Scaffold(
          backgroundColor: Brand.ink,
          appBar: AppBar(backgroundColor: Colors.transparent, foregroundColor: Colors.white, elevation: 0, title: const Text('Call')),
          body: SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(children: [
                const Spacer(),
                CircleAvatar(
                  radius: 44,
                  backgroundColor: Brand.line,
                  child: Text(_initials('${call?['leadName'] ?? ''}'), style: const TextStyle(color: Colors.white, fontSize: 30, fontWeight: FontWeight.w700)),
                ),
                const SizedBox(height: 18),
                Text('${call?['leadName'] ?? phone(call?['customerPhone'])}', textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w700)),
                if (call?['leadCompany'] != null) Text('${call!['leadCompany']}', style: const TextStyle(color: Colors.white70)),
                const SizedBox(height: 4),
                Text(phone(call?['customerPhone']), style: const TextStyle(color: Colors.white70)),
                const SizedBox(height: 26),
                Text(title, style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w600)),
                const SizedBox(height: 6),
                Text(detail, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white70)),
                const Spacer(),
                if (!ended && !isIncoming)
                  SizedBox(
                    width: 72, height: 72,
                    child: FilledButton(
                      style: FilledButton.styleFrom(backgroundColor: Brand.danger, shape: const CircleBorder(), padding: EdgeInsets.zero),
                      onPressed: hangingUp ? null : _hangup,
                      child: const Icon(Icons.call_end, size: 32, color: Colors.white),
                    ),
                  ),
                if (!ended && !isIncoming) const Padding(padding: EdgeInsets.only(top: 8), child: Text('End call', style: TextStyle(color: Colors.white70))),
                const SizedBox(height: 24),
              ]),
            ),
          ),
        );
      },
    );
  }
}

String _initials(String name) {
  final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
  if (parts.isEmpty) return '?';
  return (parts.first[0] + (parts.length > 1 ? parts.last[0] : '')).toUpperCase();
}
