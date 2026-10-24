import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Editor } from '@/components/editor/Editor';
import { color, space, type } from '@/design/tokens';
import { ensureOriginal, pin, unpin } from '@/features/immich/offload';
import { getPair } from '@/features/library/repo';
import de from '@/i18n/de';
import type { Photo } from '@/lib/db';

type Source = { cover: Photo; srcUri: string };

export default function EditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [source, setSource] = useState<Source | 'error' | null>(null);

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
      const srcUri = await ensureOriginal(srcId);
      if (alive) setSource({ cover: pair.cover, srcUri });
    })().catch(() => alive && setSource('error'));
    return () => {
      alive = false;
      if (pinnedId) unpin(pinnedId);
    };
  }, [id]);

  if (source && source !== 'error') return <Editor cover={source.cover} srcUri={source.srcUri} />;
  return (
    <View style={[styles.screen, styles.center]}>
      {source === 'error' ? (
        <>
          <Text style={[type.body, { color: color.textSecondary }]}>{de.editor.loadFailed}</Text>
          <PrimaryButton variant="secondary" label={de.common.back} onPress={() => router.back()} />
        </>
      ) : (
        <ActivityIndicator color={color.text} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg },
  center: { alignItems: 'center', justifyContent: 'center', gap: space.md },
});
