// Small building blocks used across screens.
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'calls.dart';
import 'format.dart';
import 'push.dart';
import 'session.dart';
import 'theme.dart';

/// Gives every screen the session, the call state and push.
class AppScope extends InheritedWidget {
  const AppScope({super.key, required this.session, required this.calls, required this.push, required super.child});
  final Session session;
  final CallState calls;
  final Push push;
  static AppScope of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<AppScope>()!;
  @override
  bool updateShouldNotify(AppScope old) => false;
}

class Pill extends StatelessWidget {
  const Pill(this.text, {super.key, this.color = Brand.muted, this.background});
  final String text;
  final Color color;
  final Color? background;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(color: background ?? color.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(99)),
        child: Text(text, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: color)),
      );
}

Color statusColor(String? s) => switch (s) {
      'converted' => Brand.good,
      'interested' => Brand.line,
      'follow_up' => Brand.warn,
      'lost' => Brand.muted,
      'dnd' => Brand.danger,
      _ => const Color(0xFF47506B),
    };
Color priorityColor(String? p) => switch (p) { 'hot' => const Color(0xFFB2410C), 'warm' => const Color(0xFF8A5A00), _ => const Color(0xFF3C5F80) };

Widget statusPill(String? s) => Pill(statusLabel[s] ?? s ?? '', color: statusColor(s));
Widget priorityPill(String? p) => Pill(priorityLabel[p] ?? p ?? '', color: priorityColor(p));

class EmptyNote extends StatelessWidget {
  const EmptyNote(this.title, {super.key, this.body, this.icon = Icons.inbox_outlined});
  final String title;
  final String? body;
  final IconData icon;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 40, horizontal: 24),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, size: 36, color: Brand.muted),
          const SizedBox(height: 10),
          Text(title, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15), textAlign: TextAlign.center),
          if (body != null) ...[const SizedBox(height: 6), Text(body!, style: const TextStyle(color: Brand.muted), textAlign: TextAlign.center)],
        ]),
      );
}

class ErrorRetry extends StatelessWidget {
  const ErrorRetry(this.error, this.onRetry, {super.key});
  final Object error;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(24),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const Icon(Icons.cloud_off_outlined, size: 34, color: Brand.danger),
          const SizedBox(height: 10),
          Text(error is ApiException ? (error as ApiException).message : 'Something went wrong. Please try again.', textAlign: TextAlign.center),
          const SizedBox(height: 12),
          OutlinedButton(onPressed: onRetry, child: const Text('Try again')),
        ]),
      );
}

class Section extends StatelessWidget {
  const Section({super.key, required this.title, this.action, required this.child, this.padding = const EdgeInsets.all(14)});
  final String title;
  final Widget? action;
  final Widget child;
  final EdgeInsets padding;
  @override
  Widget build(BuildContext context) => Card(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 12, 8, 4),
            child: Row(children: [Expanded(child: Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15))), ?action]),
          ),
          Padding(padding: padding, child: child),
        ]),
      );
}

void showError(BuildContext context, Object e) {
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e is ApiException ? e.message : 'Something went wrong. Please try again.'), backgroundColor: Brand.danger));
}

void showOk(BuildContext context, String text) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));

/// Loads data once and on pull-to-refresh, with loading and error states.
class Loader<T> extends StatefulWidget {
  const Loader({super.key, required this.load, required this.builder});
  final Future<T> Function() load;
  final Widget Function(BuildContext context, T data, Future<void> Function() reload) builder;
  @override
  State<Loader<T>> createState() => _LoaderState<T>();
}

class _LoaderState<T> extends State<Loader<T>> {
  T? data;
  Object? error;
  bool loading = true;

  @override
  void initState() { super.initState(); reload(); }

  Future<void> reload() async {
    setState(() { loading = true; error = null; });
    try {
      final d = await widget.load();
      if (mounted) setState(() { data = d; loading = false; });
    } catch (e) {
      if (mounted) setState(() { error = e; loading = false; });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (data == null && loading) return const Center(child: CircularProgressIndicator());
    if (data == null && error != null) return Center(child: ErrorRetry(error!, reload));
    return widget.builder(context, data as T, reload);
  }
}
