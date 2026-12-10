// Calls on the phone. MY CONNECT's server does all the checking (scope, Do Not Call, one call at a time, the
// disposition gate); this class only asks for a call, follows its state over the realtime socket, and makes
// sure an owed disposition is always on screen before anything else can be done.
//
// Live calls use the central telephony provider (Exotel): the employee's own mobile rings first, then the
// customer, who sees the central outgoing number. The built-in simulator works only in the web app (it needs
// browser audio), so the app says so instead of pretending to call.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;

import 'api.dart';
import 'session.dart';

class CallState extends ChangeNotifier {
  CallState(this.session);
  final Session session;
  Api get api => session.api;

  io.Socket? _socket;
  Map<String, dynamic>? provider; // { name, label, live, capabilities }
  bool agentPhoneSet = false;
  Map<String, dynamic>? live; // the call in progress, as the server sees it
  String stage = ''; // ringing_agent | connected | ended
  List<Map<String, dynamic>> pending = []; // calls that still need a disposition (Rule 8)
  Map<String, dynamic>? incoming; // a call ringing this person's phone right now
  List<Map<String, dynamic>> dispositions = [];
  bool connected = false;

  bool get canDial => provider?['name'] == 'exotel';
  String get dialBlockedReason {
    if (provider == null) return 'Checking telephony…';
    if (provider!['name'] == 'simulator') return 'The built-in simulator needs browser audio. Place simulator calls from the web app; live calls work here once the Super Admin switches to Exotel.';
    if (!agentPhoneSet) return 'Add your mobile number to your profile first. Your phone rings, then connects you to the customer.';
    return '';
  }

  Future<void> start() async {
    await refresh();
    _connect();
  }

  Future<void> refresh() async {
    final d = await api.get('/calls/softphone');
    provider = Map<String, dynamic>.from(d['provider'] as Map);
    agentPhoneSet = d['agentPhoneSet'] == true;
    pending = [for (final c in (d['pending'] as List? ?? const [])) Map<String, dynamic>.from(c as Map)];
    final l = d['live'];
    live = l is Map && l['call'] is Map ? Map<String, dynamic>.from(l['call'] as Map) : null;
    if (live != null) {
      stage = l['phase'] == 'connected' ? 'connected' : 'ringing_agent';
    } else if (stage != 'ended') {
      stage = '';
    }
    if (dispositions.isEmpty) {
      final r = await api.get('/calls/dispositions');
      dispositions = [for (final x in (r['dispositions'] as List)) Map<String, dynamic>.from(x as Map)];
    }
    notifyListeners();
  }

  void _connect() {
    _socket?.dispose();
    final s = io.io(
      session.server,
      io.OptionBuilder().setTransports(['websocket']).setPath('/socket.io').setAuth({'token': api.token, 'client': 'mobile'}).disableAutoConnect().enableReconnection().build(),
    );
    s.onConnect((_) { connected = true; notifyListeners(); refresh().catchError((_) {}); });
    s.onDisconnect((_) { connected = false; notifyListeners(); });
    s.on('call:provider', (d) => _update(d, 'ringing_agent'));
    s.on('call:connected', (d) { incoming = null; _update(d, 'connected'); });
    s.on('call:incoming', (d) {
      final call = _call(d);
      if (call == null) return;
      incoming = call;
      notifyListeners();
    });
    s.on('call:ended', (d) {
      final call = _call(d);
      if (incoming != null && call?['id'] == incoming!['id']) incoming = null;
      _update(d, 'ended');
      refresh().catchError((_) {}); // picks up the disposition the server now expects
    });
    s.on('presence:update', (d) {
      if (d is Map && d['userId'] == session.userId && session.user != null) {
        session.user!['agentStatus'] = d['agentStatus'];
        session.notifyListeners();
      }
    });
    s.connect();
    _socket = s;
  }

  Map<String, dynamic>? _call(dynamic d) => d is Map && d['call'] is Map ? Map<String, dynamic>.from(d['call'] as Map) : null;

  void _update(dynamic d, String newStage) {
    final call = _call(d);
    if (call == null) return;
    if (live == null || live!['id'] == call['id'] || newStage != 'ended') {
      live = call;
      stage = newStage;
      notifyListeners();
    }
  }

  /// Place a call to a lead. Throws ApiException with the server's reason (Do Not Call, busy, disposition owed…).
  Future<Map<String, dynamic>> dial(String leadId) async {
    if (pending.isNotEmpty) throw ApiException(409, 'Save the outcome of your last call before placing another.', 'DISPOSITION_PENDING');
    if (!canDial) throw ApiException(409, dialBlockedReason, 'PROVIDER_CAPABILITY');
    final r = await api.post('/calls/dial', {'leadId': leadId});
    live = Map<String, dynamic>.from(r['call'] as Map);
    stage = 'ringing_agent';
    notifyListeners();
    return live!;
  }

  Future<void> hangup() async {
    final id = live?['id'];
    if (id == null) return;
    await api.post('/calls/$id/hangup');
  }

  void clearEnded() {
    if (stage == 'ended') { live = null; stage = ''; notifyListeners(); }
  }

  Future<void> submitDisposition(String callId, Map<String, dynamic> body) async {
    await api.post('/calls/$callId/disposition', body);
    pending.removeWhere((c) => c['id'] == callId);
    if (live?['id'] == callId) { live = null; stage = ''; }
    notifyListeners();
    await refresh();
  }

  Future<void> setStatus(String status) async {
    await api.put('/auth/me/agent-status', {'status': status});
    session.user?['agentStatus'] = status;
    session.notifyListeners();
  }

  void stop() {
    _socket?.dispose();
    _socket = null;
    live = null; incoming = null; pending = []; provider = null; connected = false;
  }

  @override
  void dispose() { stop(); super.dispose(); }
}
