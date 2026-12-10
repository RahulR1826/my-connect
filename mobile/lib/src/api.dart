// HTTP client for the MY CONNECT API. The app uses the same endpoints, roles and branch scope as the web app;
// it signs in with a bearer token (stored in the phone's secure storage), never a cookie.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

class ApiException implements Exception {
  ApiException(this.status, this.message, [this.code]);
  final int status;
  final String message;
  final String? code;
  bool get unauthorized => status == 401;
  @override
  String toString() => message;
}

/// Plain HTTP is allowed only for a developer's own machine, and only in debug builds.
String? checkServerUrl(String raw) {
  final url = raw.trim().replaceAll(RegExp(r'/+$'), '');
  final uri = Uri.tryParse(url);
  if (uri == null || !uri.hasScheme || uri.host.isEmpty) return 'Enter the server address, for example https://myconnect.example.com';
  if (uri.scheme == 'https') return null;
  final local = uri.host == 'localhost' || uri.host == '10.0.2.2' || uri.host == '127.0.0.1' || RegExp(r'^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\.').hasMatch(uri.host);
  if (uri.scheme == 'http' && local && kDebugMode) return null;
  return 'The server address must start with https://';
}

class Api {
  Api({required this.baseUrl, this.token, this.onUnauthorized});

  String baseUrl; // e.g. https://myconnect.example.com (no /api)
  String? token;
  VoidCallback? onUnauthorized;
  final http.Client _http = http.Client();
  static const _timeout = Duration(seconds: 20);

  Uri _uri(String path, [Map<String, dynamic>? query]) {
    final q = query == null ? null : {for (final e in query.entries) if (e.value != null && '${e.value}'.isNotEmpty) e.key: '${e.value}'};
    return Uri.parse('$baseUrl/api$path').replace(queryParameters: q == null || q.isEmpty ? null : q);
  }

  Map<String, String> get _headers => {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'X-Client': 'myconnect-mobile',
        if (token != null) 'Authorization': 'Bearer $token',
      };

  Future<dynamic> get(String path, [Map<String, dynamic>? query]) => _send(() => _http.get(_uri(path, query), headers: _headers));
  Future<dynamic> post(String path, [Object? body]) => _send(() => _http.post(_uri(path), headers: _headers, body: jsonEncode(body ?? {})));
  Future<dynamic> put(String path, [Object? body]) => _send(() => _http.put(_uri(path), headers: _headers, body: jsonEncode(body ?? {})));
  Future<dynamic> patch(String path, [Object? body]) => _send(() => _http.patch(_uri(path), headers: _headers, body: jsonEncode(body ?? {})));
  Future<dynamic> delete(String path) => _send(() => _http.delete(_uri(path), headers: _headers));

  Future<dynamic> _send(Future<http.Response> Function() call) async {
    http.Response res;
    try {
      res = await call().timeout(_timeout);
    } on TimeoutException {
      throw ApiException(0, 'The server took too long to answer. Check your connection and try again.');
    } catch (_) {
      throw ApiException(0, 'Cannot reach the server. Check your internet connection.');
    }
    dynamic data;
    try {
      data = res.body.isEmpty ? null : jsonDecode(utf8.decode(res.bodyBytes));
    } catch (_) {
      data = null;
    }
    if (res.statusCode >= 200 && res.statusCode < 300) return data;
    final msg = data is Map && data['error'] is String ? data['error'] as String : 'Something went wrong (${res.statusCode}). Please try again.';
    final code = data is Map && data['code'] is String ? data['code'] as String : null;
    if (res.statusCode == 401 && token != null) onUnauthorized?.call();
    throw ApiException(res.statusCode, msg, code);
  }
}
