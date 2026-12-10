// MY CONNECT employee app: leads, follow-ups, calls and call outcomes on the phone.
// It talks only to the MY CONNECT server's API (the same rules, scope and audit as the web app).
import 'package:material_ui/material_ui.dart';

import 'src/calls.dart';
import 'src/push.dart';
import 'src/screens/home_shell.dart';
import 'src/screens/lead_detail_screen.dart';
import 'src/screens/login_screen.dart';
import 'src/session.dart';
import 'src/theme.dart';
import 'src/widgets.dart';

final navigatorKey = GlobalKey<NavigatorState>();

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Push.init();
  final session = Session();
  final calls = CallState(session);
  final push = Push(session, (data) => _openFromNotification(calls, data));
  session.restore(); // the splash shows until it finishes
  runApp(MyConnectApp(session: session, calls: calls, push: push));
}

/// A tapped notification carries ids only; open the item through the signed-in API.
void _openFromNotification(CallState calls, Map<String, dynamic> data) {
  final nav = navigatorKey.currentState;
  if (nav == null) return;
  switch (data['kind']) {
    case 'incoming_call':
    case 'disposition':
      calls.refresh().catchError((_) {}); // the home screen opens the call or the outcome form
    case 'follow_up_due':
      final leadId = data['leadId'];
      if (leadId is String && leadId.isNotEmpty) nav.push(MaterialPageRoute(builder: (_) => LeadDetailScreen(leadId: leadId)));
    default:
      break; // leads_assigned: the Leads tab already shows them
  }
}

class MyConnectApp extends StatelessWidget {
  const MyConnectApp({super.key, required this.session, required this.calls, required this.push});
  final Session session;
  final CallState calls;
  final Push push;

  @override
  Widget build(BuildContext context) {
    return AppScope(
      session: session,
      calls: calls,
      push: push,
      child: MaterialApp(
        title: 'MY CONNECT',
        debugShowCheckedModeBanner: false,
        navigatorKey: navigatorKey,
        theme: buildTheme(),
        home: ListenableBuilder(
          listenable: session,
          builder: (context, _) {
            if (session.restoring) return const _Splash();
            // A new key per user, so nothing from one person's session is kept for the next.
            return session.signedIn ? HomeShell(key: ValueKey(session.userId)) : const LoginScreen();
          },
        ),
      ),
    );
  }
}

class _Splash extends StatelessWidget {
  const _Splash();
  @override
  Widget build(BuildContext context) => const Scaffold(
        backgroundColor: Brand.ink,
        body: Center(child: Text('MY CONNECT', style: TextStyle(color: Colors.white, fontSize: 26, fontWeight: FontWeight.w800, letterSpacing: 1))),
      );
}
