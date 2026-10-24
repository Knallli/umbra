import { Button, LabeledContent, Section, Text, TextField, Toggle, useNativeState } from '@expo/ui/swift-ui';
import { autocorrectionDisabled, keyboardType, listRowBackground } from '@expo/ui/swift-ui/modifiers';
import { useEffect, useRef } from 'react';
import { SettingsForm } from '@/components/SettingsForm';
import { color } from '@/design/tokens';
import { MODELS } from 'image-engine';
import { formatMb, useModels } from '@/features/models/useModel';
import { useSettings } from '@/features/settings/settings';
import de from '@/i18n/de';

const row = [listRowBackground(color.surface)];

function commitQuota(draft: { current: string | null }) {
  const t = draft.current;
  draft.current = null;
  const gb = Number(t?.replace(',', '.'));
  if (t?.trim() && Number.isFinite(gb) && gb >= 0) void useSettings.getState().update({ immich: { localQuotaGb: gb } });
}

function ModelRows() {
  const { models, refresh, remove } = useModels();
  useEffect(() => {
    MODELS.forEach((m) => void refresh(m.id));
  }, [refresh]);
  return (
    <>
      {MODELS.map((m) => {
        const e = models[m.id];
        const present = e && e.phase !== 'missing' && e.phase !== 'unknown' && e.bytes > 0;
        return (
          <LabeledContent key={m.id} label={de.settings.modelNames[m.id] ?? m.name}>
            {present ? <Button label={`${formatMb(e.bytes)} · ${de.settings.modelDelete}`} systemImage="trash" onPress={() => void remove(m.id)} /> : <Text>{de.settings.modelNotLoaded}</Text>}
          </LabeledContent>
        );
      })}
    </>
  );
}

export default function LibrarySettings() {
  const { settings, update } = useSettings();
  const { immich } = settings;
  const photosAlbum = useNativeState(settings.photosAlbumName);
  const quota = useNativeState(String(immich.localQuotaGb));
  // Committed on blur: per keystroke, "20" -> "2" -> "50" would offload down to 2 GB mid-edit.
  const quotaDraft = useRef<string | null>(null);
  useEffect(() => () => commitQuota(quotaDraft), []); // leaving the page without blurring

  return (
    <SettingsForm>
      <Section title={de.settings.photosSection} footer={<Text>{de.settings.saveToPhotosFooter}</Text>} modifiers={row}>
        <Toggle label={de.settings.saveToPhotos} isOn={settings.saveToPhotos} onIsOnChange={(v) => void update({ saveToPhotos: v })} />
        {settings.saveToPhotos && (
          <LabeledContent label={de.settings.photosAlbum}>
            <TextField text={photosAlbum} onTextChange={(t) => void update({ photosAlbumName: t })} modifiers={[autocorrectionDisabled()]} />
          </LabeledContent>
        )}
      </Section>

      <Section title={de.settings.storageSection} footer={<Text>{de.settings.offloadFooter}</Text>} modifiers={row}>
        <Toggle label={de.settings.offload} isOn={immich.offloadOriginals} onIsOnChange={(v) => void update({ immich: { offloadOriginals: v } })} />
        {immich.offloadOriginals && (
          <LabeledContent label={de.settings.quota}>
            <TextField
              text={quota}
              onTextChange={(t) => (quotaDraft.current = t)}
              onFocusChange={(focused) => !focused && commitQuota(quotaDraft)}
              modifiers={[keyboardType('decimal-pad')]}
            />
          </LabeledContent>
        )}
      </Section>

      <Section title={de.settings.modelsSection} footer={<Text>{de.settings.modelsFooter}</Text>} modifiers={row}>
        <ModelRows />
      </Section>
    </SettingsForm>
  );
}
