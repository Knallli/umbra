import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { color, motion, radius, space, type } from '@/design/tokens';
import { useCulling } from '@/features/culling/queue';
import { rejectBlurry, sessionStats, unrejectMany, type SessionStats } from '@/features/culling/repo';
import { useLibrary } from '@/features/library/store';
import de from '@/i18n/de';
import { PrimaryButton } from './PrimaryButton';

/** Import summary card: follows the background analysis of one session, then offers the suggestions and a one-tap, undoable reject of the blurry ones. */
export function CullingCard({ sessionId }: { sessionId: string }) {
  const { running, done, total } = useCulling();
  const version = useLibrary((s) => s.version);
  const [stats, setStats] = useState<SessionStats | null>(null);
  const [rejected, setRejected] = useState<string[] | null>(null);

  useEffect(() => {
    let alive = true;
    void sessionStats(sessionId).then((s) => alive && setStats(s));
    return () => {
      alive = false;
    };
  }, [sessionId, version, running]);

  const parts = stats && [
    stats.bursts > 0 && de.culling.bursts(stats.bursts),
    stats.blurry > 0 && de.culling.blurryCount(stats.blurry),
    stats.eyesClosed > 0 && de.culling.eyesCount(stats.eyesClosed),
  ].filter((x): x is string => !!x);
  const first = stats && (stats.bursts ? 'bursts' : stats.blurry ? 'blurry' : stats.eyesClosed ? 'eyes' : null);

  const reject = async () => {
    const ids = await rejectBlurry(sessionId);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    setRejected(ids);
  };

  return (
    <Animated.View testID="culling-card" entering={FadeIn.duration(motion.slow)} layout={LinearTransition.duration(motion.base)} style={styles.card}>
      <Text style={styles.title} accessibilityRole="header">{de.culling.cardTitle}</Text>
      {running || !stats ? (
        <View style={styles.row} accessible accessibilityLiveRegion="polite" accessibilityLabel={de.culling.analyzing(done, total)}>
          <ActivityIndicator color={color.textSecondary} />
          <Text style={styles.body}>{de.culling.analyzing(done, total)}</Text>
        </View>
      ) : (
        <Animated.View entering={FadeIn.duration(motion.base)} style={{ gap: space.sm }}>
          <Text testID="culling-summary" style={styles.body} accessibilityLiveRegion="polite">
            {parts?.length ? parts.join(', ') : de.culling.nothing}
          </Text>
          {first && <PrimaryButton testID="culling-view" label={de.culling.view} onPress={() => router.navigate({ pathname: '/', params: { filter: first, session: sessionId, t: String(Date.now()) } })} />}
          {rejected ? (
            <Animated.View entering={FadeIn.duration(motion.base)} exiting={FadeOut.duration(motion.fast)} style={styles.undo}>
              <Text testID="culling-rejected" style={[styles.body, { flex: 1 }]} accessibilityLiveRegion="polite">{de.culling.rejected(rejected.length)}</Text>
              <PrimaryButton
                variant="ghost"
                testID="culling-undo"
                label={de.culling.undo}
                onPress={() => {
                  void unrejectMany(rejected);
                  setRejected(null);
                }}
              />
            </Animated.View>
          ) : (
            stats.blurry > 0 && <PrimaryButton variant="secondary" testID="culling-reject-blurry" label={de.culling.rejectBlurry} onPress={() => void reject()} />
          )}
          {(stats.blurry > 0 || rejected) && <Text style={styles.caption}>{de.culling.note}</Text>}
        </Animated.View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: color.surface, borderRadius: radius.md, padding: space.md, gap: space.sm },
  title: { ...type.callout, color: color.text },
  body: { ...type.body, color: color.text },
  caption: { ...type.caption, color: color.textSecondary },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  undo: { flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: color.surfaceRaised, borderRadius: radius.md, paddingLeft: space.md },
});
