// The MY CONNECT look on a phone: the web app's indigo action colour, quiet surfaces, clear status colours.
import 'package:material_ui/material_ui.dart';

class Brand {
  static const line = Color(0xFF3949D6); // the one action colour, as on the web
  static const ink = Color(0xFF151A2D);
  static const muted = Color(0xFF69747F);
  static const rule = Color(0xFFE2E6EE);
  static const surface = Color(0xFFF6F7FA);
  static const good = Color(0xFF0D8A5E);
  static const warn = Color(0xFFA8520A);
  static const danger = Color(0xFFC0392B);
}

ThemeData buildTheme() {
  final scheme = ColorScheme.fromSeed(seedColor: Brand.line, primary: Brand.line, surface: Colors.white, error: Brand.danger);
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: Brand.surface,
    appBarTheme: const AppBarTheme(backgroundColor: Colors.white, foregroundColor: Brand.ink, elevation: 0, scrolledUnderElevation: 1, centerTitle: false),
    cardTheme: CardThemeData(
      color: Colors.white, elevation: 0, margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: const BorderSide(color: Brand.rule)),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true, fillColor: Colors.white, isDense: true,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(8), borderSide: const BorderSide(color: Brand.rule)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(8), borderSide: const BorderSide(color: Brand.rule)),
    ),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(minimumSize: const Size(48, 46), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)))),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(minimumSize: const Size(48, 46), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)))),
    navigationBarTheme: const NavigationBarThemeData(backgroundColor: Colors.white, indicatorColor: Color(0xFFE6E9FB)),
    dividerTheme: const DividerThemeData(color: Brand.rule, space: 1),
  );
}
