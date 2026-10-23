import { BottomSheet, Form, Group, Host, LabeledContent, Section, Text } from '@expo/ui/swift-ui';
import { presentationDetents, presentationDragIndicator } from '@expo/ui/swift-ui/modifiers';
import { formatDateTime, formatNumber } from '@/design/format';
import de from '@/i18n/de';
import type { Photo } from '@/lib/db';

export function exifRows(p: Photo): [label: string, value: string][] {
  const m = p.metadata;
  const rows: [string, string | null][] = [
    [de.exif.camera, [m?.make, m?.model].filter(Boolean).join(' ') || null],
    [de.exif.lens, m?.lens ?? null],
    [de.exif.aperture, m?.aperture ? `f/${formatNumber(m.aperture, 1)}` : null],
    [de.exif.shutter, m?.shutter ? `${m.shutter} s` : null],
    [de.exif.iso, m?.iso ? String(m.iso) : null],
    [de.exif.focalLength, m?.focalLength ? `${formatNumber(m.focalLength, 0)} mm` : null],
    [de.exif.date, p.captureDate ? formatDateTime(p.captureDate) : null],
    [de.exif.size, p.width && p.height ? `${p.width} × ${p.height}` : null],
    [de.exif.file, p.fileName],
    [de.exif.gps, m?.latitude != null && m?.longitude != null ? de.exif.gpsYes : de.exif.gpsNo],
  ];
  return rows.filter((r): r is [string, string] => r[1] !== null);
}

/** Native SwiftUI bottom sheet listing EXIF data. */
export function ExifPanel({ photo, open, onOpenChange }: { photo: Photo; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Host colorScheme="dark" style={{ position: 'absolute', width: 1, height: 1 }}>
      <BottomSheet isPresented={open} onIsPresentedChange={onOpenChange}>
        <Group modifiers={[presentationDetents(['medium', 'large']), presentationDragIndicator('visible')]}>
          <Form>
            <Section title={de.exif.title}>
              {exifRows(photo).map(([label, value]) => (
                <LabeledContent key={label} label={label}>
                  <Text>{value}</Text>
                </LabeledContent>
              ))}
            </Section>
          </Form>
        </Group>
      </BottomSheet>
    </Host>
  );
}
