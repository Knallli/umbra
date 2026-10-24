import { Form, Host } from '@expo/ui/swift-ui';
import { background, scrollContentBackground } from '@expo/ui/swift-ui/modifiers';
import type { ReactNode } from 'react';
import { color } from '@/design/tokens';

/** Native SwiftUI Form on the app canvas; sub-pages put `Section`s inside. */
export function SettingsForm({ children }: { children: ReactNode }) {
  return (
    <Host style={{ flex: 1, backgroundColor: color.bg }} colorScheme="dark" seedColor={color.accent} useViewportSizeMeasurement>
      <Form modifiers={[scrollContentBackground('hidden'), background(color.bg)]}>{children}</Form>
    </Host>
  );
}
