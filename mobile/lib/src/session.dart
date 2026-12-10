// Who is signed in. The token lives in the phone's secure storage (Android Keystore / iOS Keychain) and is
// thrown away on sign-out, on a 401 from the server (expired, revoked or deactivated), or on a server change.
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'api.dart';

const defaultServer = String.fromEnvironment('API_BASE_URL', defaultValue: 'https://');

class Session extends ChangeNotifier {
  Session() {
    api = Api(baseUrl: '', onUnauthorized: _expired);
  }

  static const _store = FlutterSecureStorage();
  late final Api api;
  Map<String, dynamic>? user;
  String server = defaultServer;
  bool restoring = true;
  String? notice; // shown on the sign-in screen, e.g. after the session expired

  bool get signedIn => user != null;
  String get role => user?['role'] as String? ?? 'employee';
  String get userId => user?['id'] as String? ?? '';
  String get firstName => (user?['name'] as String? ?? '').split(' ').first;

  Future<void> restore() async {
    try {
      server = await _store.read(key: 'server') ?? defaultServer;
      final token = await _store.read(key: 'token');
      if (token != null && checkServerUrl(server) == null) {
        api.baseUrl = server;
        api.token = token;
        final me = await api.get('/auth/me');
        user = Map<String, dynamic>.from(me['user'] as Map);
      }
    } on ApiException catch (e) {
      if (e.unauthorized) await _clear();
    } catch (_) {
      // offline at start-up: stay signed out of the UI but keep the token for the next try
    } finally {
      restoring = false;
      notifyListeners();
    }
  }

  Future<void> signIn(String serverUrl, String email, String password) async {
    final bad = checkServerUrl(serverUrl);
    if (bad != null) throw ApiException(0, bad);
    server = serverUrl.trim().replaceAll(RegExp(r'/+$'), '');
    api.baseUrl = server;
    api.token = null;
    final d = await api.post('/auth/login', {'email': email.trim(), 'password': password});
    final token = d['token'] as String?;
    if (token == null) throw ApiException(500, 'The server did not return a session. Update the server and try again.');
    api.token = token;
    user = Map<String, dynamic>.from(d['user'] as Map);
    notice = null;
    await _store.write(key: 'server', value: server);
    await _store.write(key: 'token', value: token);
    notifyListeners();
  }

  Future<void> refreshUser() async {
    final me = await api.get('/auth/me');
    user = Map<String, dynamic>.from(me['user'] as Map);
    notifyListeners();
  }

  Future<void> signOut() async {
    try {
      await api.post('/auth/logout'); // also stops push notifications to this phone
    } catch (_) {/* signed out locally either way */}
    await _clear();
    notifyListeners();
  }

  void _expired() {
    if (user == null) return;
    notice = 'Your session ended. Please sign in again.';
    _clear().then((_) => notifyListeners());
  }

  Future<void> _clear() async {
    user = null;
    api.token = null;
    await _store.delete(key: 'token');
  }
}
