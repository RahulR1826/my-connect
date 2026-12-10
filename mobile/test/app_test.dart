import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:myconnect_mobile/src/api.dart';
import 'package:myconnect_mobile/src/format.dart';
import 'package:myconnect_mobile/src/widgets.dart';

void main() {
  group('server address', () {
    test('accepts https', () {
      expect(checkServerUrl('https://myconnect.example.com'), isNull);
      expect(checkServerUrl('https://myconnect.example.com/'), isNull);
    });
    test('refuses plain http to the internet', () {
      expect(checkServerUrl('http://myconnect.example.com'), isNotNull);
    });
    test('allows http to local and LAN addresses in debug builds only', () {
      // flutter test runs in debug mode
      expect(checkServerUrl('http://10.0.2.2:5000'), isNull);
      expect(checkServerUrl('http://192.168.1.20:5000'), isNull);
      expect(checkServerUrl('http://172.32.0.1:5000'), isNotNull); // not a private range
    });
    test('refuses junk', () {
      expect(checkServerUrl(''), isNotNull);
      expect(checkServerUrl('https://'), isNotNull);
      expect(checkServerUrl('myconnect'), isNotNull);
    });
  });

  group('formatting', () {
    test('Indian mobile numbers', () {
      expect(phone('+919876543210'), '+91 98765 43210');
      expect(phone('+14155550100'), '+14155550100');
      expect(phone(null), '');
    });
    test('durations', () {
      expect(duration(0), '0s');
      expect(duration(45), '45s');
      expect(duration(125), '2m 05s');
      expect(duration(null), '0s');
    });
    test('relative times', () {
      final past = DateTime.now().toUtc().subtract(const Duration(hours: 3)).toIso8601String();
      final future = DateTime.now().toUtc().add(const Duration(minutes: 30, seconds: 20)).toIso8601String();
      expect(relative(past), '3 h ago');
      expect(relative(future), startsWith('in '));
      expect(relative(null), 'Never');
    });
    test('rupees', () {
      expect(inr(150000), '₹1,50,000');
    });
  });

  testWidgets('error view shows the server message', (tester) async {
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: ErrorRetry(ApiException(409, 'This number is on the Do Not Call list'), () {}))));
    expect(find.text('This number is on the Do Not Call list'), findsOneWidget);
    expect(find.text('Try again'), findsOneWidget);
  });
}
