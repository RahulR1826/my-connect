// Push notifications (Firebase Cloud Messaging). Optional: switched on only when the app is built with the
// Firebase values of your own project, for example
//   flutter build apk --dart-define=FCM_PROJECT_ID=... --dart-define=FCM_APP_ID=... \
//     --dart-define=FCM_API_KEY=... --dart-define=FCM_SENDER_ID=...
// Without them the app works the same, with live updates while it is open but no notifications when it is closed.
//
// Notifications carry ids only. Tapping one opens the item through the normal signed-in API, so it can never
// show more than the person is allowed to see.
import 'dart:async';
import 'dart:io' show Platform;

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

import 'session.dart';

const _projectId = String.fromEnvironment('FCM_PROJECT_ID');
const _appId = String.fromEnvironment('FCM_APP_ID');
const _apiKey = String.fromEnvironment('FCM_API_KEY');
const _senderId = String.fromEnvironment('FCM_SENDER_ID');
const appVersion = '1.0.0';

bool get pushBuiltIn => _projectId.isNotEmpty && _appId.isNotEmpty && _apiKey.isNotEmpty && _senderId.isNotEmpty;

/// Messages that arrive while the app is closed are shown by the system; nothing to do here.
@pragma('vm:entry-point')
Future<void> firebaseBackgroundHandler(RemoteMessage message) async {}

class Push {
  Push(this.session, this.onOpen);
  final Session session;
  final void Function(Map<String, dynamic> data) onOpen; // deep link
  final StreamController<Map<String, dynamic>> foreground = StreamController.broadcast();
  bool ready = false;
  bool _listening = false; // the message listeners live as long as the app; attach them once
  String? _token;
  StreamSubscription<String>? _refresh;

  static Future<bool> init() async {
    if (!pushBuiltIn) return false;
    try {
      await Firebase.initializeApp(options: const FirebaseOptions(apiKey: _apiKey, appId: _appId, messagingSenderId: _senderId, projectId: _projectId));
      FirebaseMessaging.onBackgroundMessage(firebaseBackgroundHandler);
      return true;
    } catch (e) {
      debugPrint('Push disabled: $e');
      return false;
    }
  }

  /// After sign-in: ask permission (Android 13+ / iOS), register this phone for the session, listen for taps.
  Future<void> register() async {
    if (!pushBuiltIn || Firebase.apps.isEmpty) return;
    final m = FirebaseMessaging.instance;
    final perm = await m.requestPermission(alert: true, badge: true, sound: true);
    if (perm.authorizationStatus == AuthorizationStatus.denied) return;
    // The server sends with the FCM HTTP v1 `message.token` field, which takes this registration token.
    // The newer register()/onRegistered API returns an installation ID instead; switch both ends together.
    // ignore: deprecated_member_use
    _token = await m.getToken();
    if (_token != null) await _send(_token!);
    _refresh?.cancel();
    // ignore: deprecated_member_use
    _refresh = m.onTokenRefresh.listen(_send);
    if (!_listening) {
      _listening = true;
      FirebaseMessaging.onMessage.listen((msg) => foreground.add({...msg.data, 'title': msg.notification?.title, 'body': msg.notification?.body}));
      FirebaseMessaging.onMessageOpenedApp.listen((msg) => onOpen(msg.data));
      final first = await m.getInitialMessage();
      if (first != null) onOpen(first.data);
    }
    ready = true;
  }

  Future<void> _send(String token) async {
    try {
      await session.api.post('/auth/me/devices', {'token': token, 'platform': Platform.isIOS ? 'ios' : 'android', 'appVersion': appVersion});
    } catch (e) {
      debugPrint('Could not register for notifications: $e');
    }
  }

  /// Sign-out removes the device on the server; also drop the local token so the next person gets a new one.
  Future<void> unregister() async {
    _refresh?.cancel();
    if (pushBuiltIn && Firebase.apps.isNotEmpty) {
      // ignore: deprecated_member_use
      try { await FirebaseMessaging.instance.deleteToken(); } catch (_) {}
    }
    _token = null;
    ready = false;
  }
}
