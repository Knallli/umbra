import { Button, Form, Host, LabeledContent, Picker, SecureField, Section, Slider, Text, TextField, Toggle, useNativeState } from '@expo/ui/swift-ui';
import { autocorrectionDisabled, background, foregroundStyle, keyboardType, listRowBackground, pickerStyle, scrollContentBackground, tag, textInputAutocapitalization } from '@expo/ui/swift-ui/modifiers';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text as RNText, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatNumber } from '@/design/format';
import { color, space, type } from '@/design/tokens';
import { createClient, normalizeBaseUrl } from '@/features/immich/client';
import { processQueue, queueStats, retryFailed } from '@/features/immich/queue';
import { getApiKey, setApiKey, useSettings, type AlbumMode } from '@/features/settings/settings';
import de from '@/i18n/de';

type Stats = Awaited<ReturnType<typeof queueStats>>;
type Status = { kind: 'ok' | 'error' | 'info'; text: string } | null;

const row = [listRowBackground(color.surface)];
const statusColor = (s: NonNullable<Status>) => (s.kind === 'ok' ? color.success : s.kind === 'error' ? color.danger : color.textSecondary);
const formats = [{ value: 'jpeg', label: 'JPEG' }, { value: 'heif', label: 'HEIF' }] as const;
const modes = (['off', 'manual', 'auto'] as const).map((value) => ({ value, label: de.settings.modes[value] }));
const albumKinds = (['none', 'fixed', 'perSession'] as const).map((value) => ({ value, label: de.settings.albumKinds[value] }));

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const { settings, update } = useSettings();
  const { immich } = settings;
  const [quality, setQuality] = useState(settings.exportQuality);
  const qualityRef = useRef(quality); // onEditingChanged fires before the state update is visible
  const [stats, setStats] = useState<Stats | null>(null);
  const [hasKey, setHasKey] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [test, setTest] = useState<Status>(null);
  const [testing, setTesting] = useState(false);
  const [upload, setUpload] = useState<Status>(null);
  const [uploading, setUploading] = useState(false);

  const url = useNativeState(immich.url);
  const photosAlbum = useNativeState(settings.photosAlbumName);
  const fixedAlbum = useNativeState(immich.album.kind === 'fixed' ? immich.album.name : '');

  useEffect(() => {
    void getApiKey().then((k) => setHasKey(!!k));
    void queueStats().then(setStats);
  }, []);

  const saveKey = async () => {
    if (!keyDraft.trim()) return;
    await setApiKey(keyDraft);
    setKeyDraft('');
    setHasKey(true);
  };

  const runTest = async () => {
    let note = '';
    setTesting(true);
    setTest(null);
    try {
      await saveKey();
      const key = (await getApiKey()) ?? '';
      const client = createClient(immich.url, key);
      if (normalizeBaseUrl(immich.url).startsWith('http://')) note = ` ${de.settings.httpWarning}`;
      const v = await client.ping();
      const version = `${v.major}.${v.minor}.${v.patch}`;
      if (!key) {
        setTest({ kind: 'info', text: de.settings.testServerOnly(version) + note });
      } else {
        const me = await client.validateKey();
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setTest({ kind: 'ok', text: de.settings.testOk(version, me.name || me.email) + note });
      }
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setTest({ kind: 'error', text: de.settings.testFail(e instanceof Error ? e.message : String(e)) + note });
    } finally {
      setTesting(false);
    }
  };

  const runUpload = async () => {
    setUploading(true);
    setUpload(null);
    try {
      const r = await processQueue();
      setUpload(
        r.skipped
          ? { kind: 'info', text: de.settings.skipped[r.skipped] }
          : { kind: r.failed ? 'error' : 'ok', text: de.settings.uploadResult(r.done, r.failed) },
      );
      if (!r.skipped && !r.failed) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setUpload({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setUploading(false);
      setStats(await queueStats());
    }
  };

  const setAlbum = (kind: AlbumMode['kind']) =>
    update({ immich: { album: kind === 'fixed' ? { kind, name: fixedAlbum.value || 'Umbra' } : ({ kind } as AlbumMode) } });

  return (
    <View style={styles.screen}>
      <RNText style={[styles.title, { paddingTop: insets.top + space.xs }]} accessibilityRole="header">
        {de.settings.title}
      </RNText>
      <Host style={{ flex: 1 }} colorScheme="dark" seedColor={color.accent} useViewportSizeMeasurement>
        <Form modifiers={[scrollContentBackground('hidden'), background(color.bg)]}>
          <Section title={de.settings.storage} footer={<Text>{de.settings.saveToPhotosFooter}</Text>} modifiers={row}>
            <Toggle label={de.settings.saveToPhotos} isOn={settings.saveToPhotos} onIsOnChange={(v) => void update({ saveToPhotos: v })} />
            {settings.saveToPhotos && (
              <LabeledContent label={de.settings.photosAlbum}>
                <TextField text={photosAlbum} onTextChange={(t) => void update({ photosAlbumName: t })} modifiers={[autocorrectionDisabled()]} />
              </LabeledContent>
            )}
          </Section>

          <Section title={de.settings.export} modifiers={row}>
            <Picker label={de.settings.format} selection={settings.exportFormat} onSelectionChange={(v: 'jpeg' | 'heif') => void update({ exportFormat: v })}>
              {formats.map((f) => (
                <Text key={f.value} modifiers={[tag(f.value)]}>{f.label}</Text>
              ))}
            </Picker>
            <LabeledContent label={de.settings.quality}>
              <Text>{`${formatNumber(Math.round(quality * 100), 0)} %`}</Text>
            </LabeledContent>
            <Slider
              value={quality}
              min={0.5}
              max={1}
              step={0.05}
              onValueChange={(v) => {
                qualityRef.current = v;
                setQuality(v);
              }}
              onEditingChanged={(editing) => !editing && void update({ exportQuality: qualityRef.current })}
             
            />
          </Section>

          <Section title={de.settings.immich} footer={<Text>{de.settings.offloadFooter}</Text>} modifiers={row}>
            <LabeledContent label={de.settings.serverUrl}>
              <TextField
                text={url}
                placeholder={de.settings.serverUrlPlaceholder}
                onTextChange={(t) => void update({ immich: { url: t.trim() } })}
                modifiers={[keyboardType('url'), autocorrectionDisabled(), textInputAutocapitalization('never')]}
              />
            </LabeledContent>
            <LabeledContent label={de.settings.apiKey}>
              <SecureField
                placeholder={hasKey ? de.settings.apiKeyStored : de.settings.apiKeyPlaceholder}
                onTextChange={setKeyDraft}
                onFocusChange={(focused) => !focused && void saveKey()}
              />
            </LabeledContent>
            <Button label={testing ? de.settings.testing : de.settings.test} onPress={() => void runTest()} />
            {test && <Text modifiers={[foregroundStyle(statusColor(test))]}>{test.text}</Text>}
            <Picker label={de.settings.uploadMode} selection={immich.mode} modifiers={[pickerStyle('segmented')]} onSelectionChange={(v: 'off' | 'manual' | 'auto') => void update({ immich: { mode: v } })}>
              {modes.map((m) => (
                <Text key={m.value} modifiers={[tag(m.value)]}>{m.label}</Text>
              ))}
            </Picker>
            <Toggle label={de.settings.wifiOnly} isOn={immich.wifiOnly} onIsOnChange={(v) => void update({ immich: { wifiOnly: v } })} />
            <Picker label={de.settings.album} selection={immich.album.kind} onSelectionChange={(k: AlbumMode['kind']) => void setAlbum(k)}>
              {albumKinds.map((a) => (
                <Text key={a.value} modifiers={[tag(a.value)]}>{a.label}</Text>
              ))}
            </Picker>
            {immich.album.kind === 'fixed' && (
              <LabeledContent label={de.settings.albumName}>
                <TextField text={fixedAlbum} onTextChange={(t) => t.trim() && void update({ immich: { album: { kind: 'fixed', name: t } } })} modifiers={[autocorrectionDisabled()]} />
              </LabeledContent>
            )}
            <Toggle label={de.settings.offload} isOn={immich.offloadOriginals} onIsOnChange={(v) => void update({ immich: { offloadOriginals: v } })} />
            <Button label={uploading ? de.settings.uploading : de.settings.uploadNow} onPress={() => void runUpload()} />
            {upload && <Text modifiers={[foregroundStyle(statusColor(upload))]}>{upload.text}</Text>}
            {stats && <Text modifiers={[foregroundStyle(color.textSecondary)]}>{de.settings.queue(stats.pending + stats.uploading, stats.failed, stats.done)}</Text>}
            <Button
              label={de.settings.retry}
              onPress={() => void retryFailed().then(queueStats).then(setStats)}
            />
          </Section>

          <Section title={de.settings.about} modifiers={row}>
            <LabeledContent label={de.settings.version}>
              <Text>{Constants.expoConfig?.version ?? ''}</Text>
            </LabeledContent>
          </Section>
        </Form>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  title: { ...type.largeTitle, color: color.text, paddingHorizontal: space.md },
});
