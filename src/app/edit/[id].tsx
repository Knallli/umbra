import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Editor } from '@/components/editor/Editor';
import { color, space, type } from '@/design/tokens';
import { ensureOriginal, pin, unpin, type OriginalSource } from '@/features/immich/offload';
import { originalErrorMessage } from '@/features/immich/originalMessage';
import { getPair } from '@/features/library/repo';
import de from '@/i18n/de';
import type { Photo } from '@/lib/db';

type Source = { cover: Photo; srcUri: string };

export default function EditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [source, setSource] = useState<Source | null>(null);
  const [loading, setLoading] = useState<{ from: OriginalSource | null; progress: number | null }>({ from: null, progress: null });
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    let pinnedId: string | null = null;
    (async () => {
      const pair = await getPair(id);
      if (!pair) throw new Error('not found');
      const srcId = (pair.raw ?? pair.cover).id;
      if (alive) {
        pin(srcId); // offload must not delete the original while it is being edited
        pinnedId = srcId;
      }
      // a RAW needs its original on this iPhone: from Immich, or from the camera if it is only there
      const srcUri = await ensureOriginal(srcId, {
        onSource: (from) => alive && setLoading({ from, progress: null }),
        onProgress: (progress) => alive && setLoading((l) => ({ ...l, progress })),
      });
      if (alive) setSource({ cover: pair.cover, srcUri });
    })().catch((e) => alive && setError(originalErrorMessage(e)));
    return () => {
      alive = false;
      if (pinnedId) unpin(pinnedId);
    };
  }, [id, attempt]);

  if (source) return <Editor cover={source.cover} srcUri={source.srcUri} />;
  return (
    <View style={[styles.screen, styles.center]}>
      {error ? (
        <>
          <Text style={[type.body, styles.message]} testID="edit-load-error">{error}</Text>
          <PrimaryButton testID="edit-retry" label={de.original.retry} onPress={() => {
            setError('');
            setLoading({ from: null, progress: null });
            setAttempt((n) => n + 1);
          }} />
          <PrimaryButton variant="secondary" label={de.common.back} onPress={() => router.back()} />
        </>
      ) : (
        <>
          <ActivityIndicator color={color.text} />
          {loading.from && (
            <Text style={[type.body, styles.message]} accessibilityLiveRegion="polite">
              {de.original.loading(loading.from)}
              {loading.progress ? ` ${Math.round(loading.progress * 100)} %` : ''}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  center: { alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.lg },
  message: { color: color.textSecondary, textAlign: 'center' },
});
