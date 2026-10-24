import { Button, LabeledContent, Picker, SecureField, Section, Text, TextField, Toggle, useNativeState } from '@expo/ui/swift-ui';
import { accessibilityLabel, autocorrectionDisabled, foregroundStyle, keyboardType, listRowBackground, pickerStyle, tag, textInputAutocapitalization } from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { SettingsForm } from '@/components/SettingsForm';
import { color } from '@/design/tokens';
import { syncImmichLibrary } from '@/features/immich/library';
import { createClient, normalizeBaseUrl } from '@/features/immich/client';
import { processQueue, queueStats, retryFailed } from '@/features/immich/queue';
import { getApiKey, setApiKey, useSettings, type AlbumMode } from '@/features/settings/settings';
import de from '@/i18n/de';

type Stats = Awaited<ReturnType<typeof queueStats>>;
type Status = { kind: 'ok' | 'error' | 'info'; text: string } | null;

const row = [listRowBackground(color.surface)];
const statusColor = (s: NonNullable<Status>) => (s.kind === 'ok' ? color.success : s.kind === 'error' ? color.danger : color.textSecondary);
const modes = (['off', 'manual', 'auto'] as const).map((value) => ({ value, label: de.settings.modes[value] }));
const albumKinds = (['none', 'fixed', 'perSession'] as const).map((value) => ({ value, label: de.settings.albumKinds[value] }));

export default function ImmichSettings() {
  const { settings, update } = useSettings();
  const { immich } = settings;
  const [stats, setStats] = useState<Stats | null>(null);
  const [hasKey, setHasKey] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [test, setTest] = useState<Status>(null);
  const [testing, setTesting] = useState(false);
  const [upload, setUpload] = useState<Status>(null);
  const [uploading, setUploading] = useState(false);

  const url = useNativeState(immich.url);
  const fixedAlbum = useNativeState(immich.album.kind === 'fixed' ? immich.album.name : '');
  useEffect(() => {
    void getApiKey().then((k) => setHasKey(!!k));
    void queueStats().then(setStats);
  }, []);

  const draftRef = useRef('');
  useEffect(() => {
    draftRef.current = keyDraft;
  }, [keyDraft]);
  // A key typed but never blurred (leaving the screen straight away) is still saved. The URL is saved on every change.
  useEffect(() => () => void (draftRef.current.trim() && setApiKey(draftRef.current)), []);

  const saveKey = async () => {
    if (!keyDraft.trim()) return;
    await setApiKey(keyDraft);
    setKeyDraft('');
    setHasKey(true);
  };

  const [sync, setSync] = useState<Status>(null);
  const runSync = async () => {
    setSync({ kind: 'info', text: de.settings.syncing });
    try {
      const r = await syncImmichLibrary();
      setSync(r.skipped ? { kind: 'info', text: de.settings.skipped[r.skipped] } : { kind: 'ok', text: de.settings.syncDone(r.added) });
    } catch (e) {
      setSync({ kind: 'error', text: de.settings.syncFail(String(e instanceof Error ? e.message : e)) });
    }
  };

  const runTest = async () => {
    if (!normalizeBaseUrl(immich.url)) return setTest({ kind: 'error', text: de.settings.skipped.noUrl }); // fetch would resolve a relative URL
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
    <SettingsForm>
      <Section title={de.settings.serverSection} footer={<Text>{de.settings.serverFooter}</Text>} modifiers={row}>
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
        <Button label={testing ? de.settings.testing : de.settings.test} systemImage="checkmark.shield" onPress={() => void runTest()} />
        {test && <Text modifiers={[foregroundStyle(statusColor(test))]}>{test.text}</Text>}
      </Section>

      <Section title={de.settings.uploadSection} footer={<Text>{de.settings.uploadFooter}</Text>} modifiers={row}>
        <Picker label={de.settings.uploadMode} selection={immich.mode} modifiers={[pickerStyle('segmented'), accessibilityLabel(de.settings.uploadMode)]} onSelectionChange={(v: 'off' | 'manual' | 'auto') => void update({ immich: { mode: v } })}>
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
      </Section>

      <Section title={de.settings.queueSection} modifiers={row}>
        {stats && <Text modifiers={[foregroundStyle(color.textSecondary)]}>{de.settings.queue(stats.pending + stats.uploading, stats.failed, stats.done)}</Text>}
        <Button label={uploading ? de.settings.uploading : de.settings.uploadNow} systemImage="arrow.up.circle" onPress={() => void runUpload()} />
        {upload && <Text modifiers={[foregroundStyle(statusColor(upload))]}>{upload.text}</Text>}
        {!!stats?.failed && <Button label={de.settings.retry} systemImage="arrow.clockwise" onPress={() => void retryFailed().then(queueStats).then(setStats)} />}
      </Section>

      <Section title={de.settings.librarySection} footer={<Text>{de.settings.syncFooter}</Text>} modifiers={row}>
        <Button label={de.settings.syncLibrary} systemImage="icloud.and.arrow.down" onPress={() => void runSync()} />
        {sync && <Text modifiers={[foregroundStyle(statusColor(sync))]}>{sync.text}</Text>}
      </Section>
    </SettingsForm>
  );
}
