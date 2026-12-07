import 'package:flutter_test/flutter_test.dart';
import 'package:nkuku_mobile/services/deep_link_service.dart';

void main() {
  group('DeepLinkService.impersonationHandoffToken', () {
    test('extracts the handoff token from a valid deep link', () {
      final uri = Uri.parse('nkuku://impersonate?handoff=abc123token');
      expect(DeepLinkService.impersonationHandoffToken(uri), 'abc123token');
    });

    test('url-encoded tokens round-trip', () {
      final uri = Uri.parse(
          'nkuku://impersonate?handoff=${Uri.encodeComponent('a+b/c=')}');
      expect(DeepLinkService.impersonationHandoffToken(uri), 'a+b/c=');
    });

    test('ignores other schemes', () {
      final uri = Uri.parse('https://impersonate?handoff=abc');
      expect(DeepLinkService.impersonationHandoffToken(uri), isNull);
    });

    test('ignores other nkuku hosts', () {
      final uri = Uri.parse('nkuku://billing?handoff=abc');
      expect(DeepLinkService.impersonationHandoffToken(uri), isNull);
    });

    test('ignores missing or empty handoff param', () {
      expect(
          DeepLinkService.impersonationHandoffToken(
              Uri.parse('nkuku://impersonate')),
          isNull);
      expect(
          DeepLinkService.impersonationHandoffToken(
              Uri.parse('nkuku://impersonate?handoff=')),
          isNull);
    });
  });
}
