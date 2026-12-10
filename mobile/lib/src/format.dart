// Labels and formatting shared by every screen. Same words as the web app.
import 'package:intl/intl.dart';

const statusLabel = {
  'new': 'New', 'contacted': 'Contacted', 'interested': 'Interested', 'follow_up': 'Follow-up',
  'converted': 'Converted', 'lost': 'Lost', 'dnd': 'Do not call',
};
const priorityLabel = {'hot': 'Hot', 'warm': 'Warm', 'cold': 'Cold'};
const roleLabel = {'super_admin': 'Super Admin', 'branch_admin': 'Branch Admin', 'team_leader': 'Team Leader', 'employee': 'Employee'};
const agentLabel = {'available': 'Available', 'ringing': 'Ringing', 'on_call': 'On a call', 'wrap_up': 'Wrap-up', 'break': 'On break', 'offline': 'Offline'};
const callStatusLabel = {
  'initiated': 'Dialling', 'ringing': 'Ringing', 'answered': 'Answered', 'completed': 'Answered', 'missed': 'Missed',
  'failed': 'Failed', 'busy': 'Busy', 'transferred': 'Transferred', 'canceled': 'Cancelled',
};
const dispositionLabel = {
  'interested': 'Interested', 'callback_requested': 'Callback requested', 'information_shared': 'Information shared',
  'converted': 'Converted / Sale closed', 'not_interested': 'Not interested', 'wrong_number': 'Wrong number',
  'dnd_requested': 'Do not call again', 'no_answer': 'No answer', 'busy': 'Busy', 'switched_off': 'Switched off / unreachable',
};
const urgencyLabel = {'now': 'Call now', 'today': 'Call today', 'this_week': 'This week', 'no_rush': 'No rush', 'none': 'No calls'};

DateTime? parseTime(dynamic iso) => iso is String && iso.isNotEmpty ? DateTime.tryParse(iso)?.toLocal() : null;

String dateTime(dynamic iso) {
  final t = parseTime(iso);
  if (t == null) return '';
  final now = DateTime.now();
  final sameDay = t.year == now.year && t.month == now.month && t.day == now.day;
  return sameDay ? 'Today, ${DateFormat.jm().format(t)}' : DateFormat('d MMM, h:mm a').format(t);
}

String relative(dynamic iso) {
  final t = parseTime(iso);
  if (t == null) return 'Never';
  final d = DateTime.now().difference(t);
  if (d.isNegative) {
    final a = d.abs();
    if (a.inMinutes < 60) return 'in ${a.inMinutes.clamp(1, 59)} min';
    if (a.inHours < 24) return 'in ${a.inHours} h';
    return 'in ${a.inDays} d';
  }
  if (d.inMinutes < 1) return 'just now';
  if (d.inMinutes < 60) return '${d.inMinutes} min ago';
  if (d.inHours < 24) return '${d.inHours} h ago';
  if (d.inDays < 30) return '${d.inDays} d ago';
  return DateFormat('d MMM y').format(t);
}

String duration(dynamic sec) {
  final s = (sec is num ? sec.toInt() : 0);
  if (s <= 0) return '0s';
  final m = s ~/ 60, r = s % 60;
  return m == 0 ? '${r}s' : '${m}m ${r.toString().padLeft(2, '0')}s';
}

/// +919876543210 -> +91 98765 43210
String phone(dynamic p) {
  final v = '${p ?? ''}';
  final m = RegExp(r'^\+91(\d{5})(\d{5})$').firstMatch(v);
  return m == null ? v : '+91 ${m[1]} ${m[2]}';
}

String inr(dynamic n) => n is num ? NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0).format(n) : '';
