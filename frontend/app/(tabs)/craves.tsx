// app/(tabs)/craves.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { FlashList, ViewToken } from '@shopify/flash-list';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { SkeletonRowList } from '../../src/components/SkeletonCard';
import { SectionHeader } from '../../src/components/SectionHeader';
import { useCravesStore } from '../../src/stores/cravesStore';
import { useDiscoveryContextStore } from '../../src/stores/discoveryContextStore';
import { useCravesReasoned } from '../../src/hooks/useCravesReasoned';
import { useLocation } from '../../src/hooks/useLocation';
import { useToast } from '../../src/hooks/useToast';
import { Colors, Spacing, Radius } from '../../src/constants/colors';
import { withImageWidth, AVATAR_IMAGE_WIDTH } from '../../src/utils/imageUrl';
import { deriveCraveClusters, CraveCluster } from '../../src/utils/craveClusters';
import { usePrefetchPlace } from '../../src/hooks/usePrefetchPlace';
import { PlaceCardCompact } from '../../src/components/PlaceCardCompact';
import type { DecisionSessionCard } from '../../src/api/decisionSession';
import { EmptyState } from '../../src/components/EmptyState';
import { ErrorState } from '../../src/components/ErrorState';
import { getCraveItems, CraveItem, getMyPlaceSaves, PlaceSaveItem, deletePlaceSave } from '../../src/api/crave';
import { SavedPlace } from '../../src/api/saves';
import { useAuthStore } from '../../src/stores/authStore';
import { AuthSheet } from '../../src/components/AuthSheet';
import { ShareLinkSheet } from '../../src/components/ShareLinkSheet';
import { logRecommendationEvent, logRecommendationEvents } from '../../src/utils/recommendationEventQueue';
import { errorMessageFor } from '../../src/utils/errorMessage';

const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 50, minimumViewTime: 250 };

type CravesRow =
  | { kind: 'reasoned-header'; degraded: boolean }
  | { kind: 'reasoned-loading' }
  | { kind: 'reasoned-empty' }
  | { kind: 'reasoned-card'; card: DecisionSessionCard; position: number }
  | { kind: 'cluster-header'; cluster: CraveCluster }
  | { kind: 'cluster-item'; cluster: CraveCluster; item: SavedPlace; position: number }
  | { kind: 'full-list-header' }
  | { kind: 'save'; item: SavedPlace; position: number }
  | { kind: 'section'; section: 'craves' | 'added' }
  | { kind: 'crave'; item: CraveItem; matchedPosition: number | null }
  | { kind: 'place-save'; item: PlaceSaveItem; matchedPosition: number | null }
  | { kind: 'craves-loading' }
  | { kind: 'craves-error' }
  | { kind: 'place-saves-loading' }
  | { kind: 'place-saves-error' };

export default function CravesScreen() {
  const router = useRouter();
  const setRequestSavedMapView = useDiscoveryContextStore((s) => s.setRequestSavedMapView);
  const prefetchPlace = usePrefetchPlace();
  const { saves, loading: savesLoading, error: savesError, loadSaves, removeSave } = useCravesStore();
  const toast = useToast((s) => s.show);
  const user = useAuthStore((s) => s.user);
  const reasonedQuery = useCravesReasoned();
  const location = useLocation();

  const [craves, setCraves] = useState<CraveItem[]>([]);
  const [cravesLoading, setCravesLoading] = useState(false);
  const [cravesError, setCravesError] = useState<string | null>(null);
  const [cravesLoadedForUserId, setCravesLoadedForUserId] = useState<string | null>(null);
  const [placeSaves, setPlaceSaves] = useState<PlaceSaveItem[]>([]);
  const [placeSavesLoading, setPlaceSavesLoading] = useState(false);
  const [placeSavesError, setPlaceSavesError] = useState<string | null>(null);
  const [placeSavesLoadedForUserId, setPlaceSavesLoadedForUserId] = useState<string | null>(null);
  const [deletingPlaceSaveId, setDeletingPlaceSaveId] = useState<string | null>(null);
  const [authVisible, setAuthVisible] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const [pullRefreshing, setPullRefreshing] = useState(false);

  const accountGenerationRef = useRef(0);
  const exposedRowsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    accountGenerationRef.current += 1;
    exposedRowsRef.current = new Set();
    setCraves([]);
    setCravesError(null);
    setCravesLoadedForUserId(null);
    setPlaceSaves([]);
    setPlaceSavesError(null);
    setPlaceSavesLoadedForUserId(null);
  }, [user?.id]);

  const loadCraves = React.useCallback(() => {
    const myGeneration = accountGenerationRef.current;
    const targetUserId = user?.id ?? null;
    setCravesLoading(true);
    setCravesError(null);
    return getCraveItems()
      .then((items) => {
        if (myGeneration !== accountGenerationRef.current) return;
        if (__DEV__) console.log('[CRAVES] CRAVES_LOADED', { count: items.length });
        setCraves(items);
      })
      .catch((err: unknown) => {
        if (myGeneration !== accountGenerationRef.current) return;
        if (__DEV__) {
          const status = typeof err === 'object' && err !== null && 'response' in err
            ? (err as { response?: { status?: number } }).response?.status
            : undefined;
          console.log('[CRAVES] CRAVES_ERROR', status, err instanceof Error ? err.message : String(err));
        }
        setCravesError(errorMessageFor(err, "Couldn't load Craves right now."));
      })
      .finally(() => {
        if (myGeneration !== accountGenerationRef.current) return;
        setCravesLoading(false);
        setCravesLoadedForUserId(targetUserId);
      });
  }, [user?.id]);

  const loadPlaceSaves = React.useCallback(() => {
    const myGeneration = accountGenerationRef.current;
    const targetUserId = user?.id ?? null;
    setPlaceSavesLoading(true);
    setPlaceSavesError(null);
    return getMyPlaceSaves()
      .then((items) => {
        if (myGeneration !== accountGenerationRef.current) return;
        setPlaceSaves(items);
      })
      .catch((err: unknown) => {
        if (myGeneration !== accountGenerationRef.current) return;
        if (__DEV__) console.log('[CRAVES] PLACE_SAVES_ERROR', err instanceof Error ? err.message : String(err));
        // Preserve last successful data. A failed request is not a
        // successful empty response.
        setPlaceSavesError(errorMessageFor(err, "Couldn't load added places right now."));
      })
      .finally(() => {
        if (myGeneration !== accountGenerationRef.current) return;
        setPlaceSavesLoading(false);
        setPlaceSavesLoadedForUserId(targetUserId);
      });
  }, [user?.id]);

  const handleDeletePlaceSave = React.useCallback(
    async (item: PlaceSaveItem) => {
      if (deletingPlaceSaveId) return;
      setDeletingPlaceSaveId(item.id);
      // Optimistic -- the delete key is place_name, not this row's id (see
      // deletePlaceSave's own comment: HitlistSave has no client-facing id
      // for this), so remove by the same field the backend matches on.
      const previous = placeSaves;
      setPlaceSaves((current) => current.filter((p) => p.place_name !== item.place_name));
      try {
        await deletePlaceSave(item.place_name);
      } catch (err) {
        if (__DEV__) console.log('[CRAVES] DELETE_PLACE_SAVE_ERROR', err instanceof Error ? err.message : String(err));
        setPlaceSaves(previous);
        toast("Couldn't remove that. Try again.");
      } finally {
        setDeletingPlaceSaveId(null);
      }
    },
    [deletingPlaceSaveId, placeSaves, toast],
  );

  useEffect(() => {
    if (!user) return;
    void loadSaves(user.id);
  }, [user?.id, loadSaves]);

  useEffect(() => {
    if (!user) return;
    void loadCraves();
    void loadPlaceSaves();
  }, [user?.id, loadCraves, loadPlaceSaves]);

  const handlePullRefresh = React.useCallback(async () => {
    if (!user) return;
    setPullRefreshing(true);
    try {
      await Promise.all([loadSaves(user.id), loadCraves(), loadPlaceSaves()]);
    } finally {
      setPullRefreshing(false);
    }
  }, [user, loadSaves, loadCraves, loadPlaceSaves]);

  // Craves Screen Contract §6: cuisine/geography-derived clusters over the
  // native saved pool ("Ramen," "Near Home," "Worth the Drive") -- purely
  // client-side, present only once the pool is large/varied enough to
  // cluster meaningfully (deriveCraveClusters returns [] otherwise).
  const clusters = useMemo(() => deriveCraveClusters(saves, location), [saves, location]);

  // Build all place-bearing sections into the FlashList data stream so the
  // same actual viewability contract applies to Saves, matched shared Craves,
  // and matched manual Added entries.
  const rows = useMemo<CravesRow[]>(() => {
    const next: CravesRow[] = [];

    // Craves Screen Contract §5/§6: the reasoned subset is the first
    // viewport, not the full saved list -- this is "resolve saved intent",
    // not a bookmark browser.
    const hasAnySaved = saves.length > 0 || craves.length > 0 || placeSaves.length > 0;
    const reasonedDegraded = Boolean(reasonedQuery.data?.degraded);
    if (reasonedQuery.isLoading && hasAnySaved) {
      next.push({ kind: 'reasoned-header', degraded: false }, { kind: 'reasoned-loading' });
    } else if (reasonedQuery.data && reasonedQuery.data.cards.length > 0) {
      next.push({ kind: 'reasoned-header', degraded: reasonedDegraded });
      reasonedQuery.data.cards.forEach((card, position) => {
        next.push({ kind: 'reasoned-card', card, position });
      });
    } else if (reasonedQuery.isSuccess && hasAnySaved) {
      // Contract §12: honest "nothing fits right now," distinct from the
      // true empty-saved-list state below -- never just blank.
      next.push({ kind: 'reasoned-header', degraded: reasonedDegraded }, { kind: 'reasoned-empty' });
    }

    for (const cluster of clusters) {
      next.push({ kind: 'cluster-header', cluster });
      cluster.items.forEach((item, position) => next.push({ kind: 'cluster-item', cluster, item, position }));
    }

    if (hasAnySaved) next.push({ kind: 'full-list-header' });

    saves.forEach((item, position) => next.push({ kind: 'save', item, position }));

    if (cravesLoading || (user?.id && cravesLoadedForUserId !== user.id)) {
      next.push({ kind: 'section', section: 'craves' }, { kind: 'craves-loading' });
    } else if (cravesError) {
      next.push({ kind: 'section', section: 'craves' }, { kind: 'craves-error' });
    } else if (craves.length > 0) {
      next.push({ kind: 'section', section: 'craves' });
      let matchedPosition = 0;
      for (const item of craves) {
        const position = item.matched_place_id ? matchedPosition++ : null;
        next.push({ kind: 'crave', item, matchedPosition: position });
      }
    }

    if (placeSavesLoading || (user?.id && placeSavesLoadedForUserId !== user.id)) {
      next.push({ kind: 'section', section: 'added' }, { kind: 'place-saves-loading' });
    } else if (placeSavesError && placeSaves.length === 0) {
      next.push({ kind: 'section', section: 'added' }, { kind: 'place-saves-error' });
    } else if (placeSaves.length > 0) {
      next.push({ kind: 'section', section: 'added' });
      let matchedPosition = 0;
      for (const item of placeSaves) {
        const position = item.place_id ? matchedPosition++ : null;
        next.push({ kind: 'place-save', item, matchedPosition: position });
      }
      if (placeSavesError) next.push({ kind: 'place-saves-error' });
    }

    return next;
  }, [
    saves,
    clusters,
    craves,
    cravesLoading,
    cravesError,
    cravesLoadedForUserId,
    placeSaves,
    placeSavesLoading,
    placeSavesError,
    reasonedQuery.data,
    reasonedQuery.isLoading,
    reasonedQuery.isSuccess,
    placeSavesLoadedForUserId,
    user?.id,
  ]);

  const handleViewableItemsChangedRef = useRef<(
    info: { viewableItems: ViewToken<CravesRow>[] }
  ) => void>(() => {});

  handleViewableItemsChangedRef.current = ({ viewableItems }) => {
    const events: Parameters<typeof logRecommendationEvents>[0] = [];

    for (const token of viewableItems) {
      if (!token.isViewable || !token.item) continue;
      const row = token.item;

      if (row.kind === 'reasoned-card') {
        const key = `reasoned:${row.card.place.id}`;
        if (exposedRowsRef.current.has(key)) continue;
        exposedRowsRef.current.add(key);
        events.push({
          surface: 'craves',
          event_type: 'impression',
          place_id: row.card.place.id,
          position: row.position,
          rank_percentile: row.card.place.rank_percentile,
          city_id: row.card.place.city_id ?? null,
          decision_role: row.card.role,
        });
        continue;
      }

      if (row.kind === 'cluster-item') {
        const key = `cluster:${row.cluster.id}:${row.item.id}`;
        if (exposedRowsRef.current.has(key)) continue;
        exposedRowsRef.current.add(key);
        events.push({
          surface: 'craves',
          event_type: 'impression',
          place_id: row.item.id,
          position: row.position,
          rank_percentile: row.item.rank_percentile,
          city_id: row.item.city_id ?? null,
        });
        continue;
      }

      if (row.kind === 'save') {
        const key = `save:${row.item.id}`;
        if (exposedRowsRef.current.has(key)) continue;
        exposedRowsRef.current.add(key);
        events.push({
          surface: 'craves',
          event_type: 'impression',
          place_id: row.item.id,
          position: row.position,
          rank_percentile: row.item.rank_percentile,
          city_id: row.item.city_id ?? null,
        });
        continue;
      }

      if (row.kind === 'crave' && row.item.matched_place_id && row.matchedPosition !== null) {
        const key = `crave:${row.item.id}`;
        if (exposedRowsRef.current.has(key)) continue;
        exposedRowsRef.current.add(key);
        events.push({
          surface: 'craves',
          event_type: 'impression',
          place_id: row.item.matched_place_id,
          position: row.matchedPosition,
        });
        continue;
      }

      if (row.kind === 'place-save' && row.item.place_id && row.matchedPosition !== null) {
        const key = `place-save:${row.item.id}`;
        if (exposedRowsRef.current.has(key)) continue;
        exposedRowsRef.current.add(key);
        events.push({
          surface: 'craves',
          event_type: 'impression',
          place_id: row.item.place_id,
          position: row.matchedPosition,
        });
      }
    }

    if (events.length > 0) logRecommendationEvents(events);
  };

  const onViewableItemsChanged = useRef((info: { viewableItems: ViewToken<CravesRow>[] }) => {
    handleViewableItemsChangedRef.current(info);
  }).current;

  // Hoisted out of the FlashList `renderItem` prop and memoized: an inline
  // renderItem is reconstructed on every render of this screen, and every
  // onPress/onPressIn closure it builds for each row goes with it -- new
  // function identities on every unrelated state change (e.g. one row's
  // delete completing) defeat PlaceCardCompact's own React.memo wrapping,
  // forcing every visible card to re-render instead of just the one that
  // actually changed. Depends only on the handful of stable/rarely-changing
  // values the row bodies actually reference, not on `rows`/`saves`
  // themselves, so this reference stays stable across the vast majority of
  // re-renders (a save toggling, a viewability tick, etc.).
  const renderRow = React.useCallback(
    ({ item: row }: { item: CravesRow }) => {
      if (row.kind === 'reasoned-header') {
        return (
          <View style={styles.cravesHeader}>
            <Text style={styles.cravesTitle}>Try one of these</Text>
            <Text style={styles.cravesSub}>
              {row.degraded
                ? 'Confidence is lower right now, so these are the best answers CRAVE can support.'
                : 'From your saved places, right now'}
            </Text>
          </View>
        );
      }

      if (row.kind === 'reasoned-loading') {
        return <View style={styles.list}><SkeletonRowList count={2} /></View>;
      }

      if (row.kind === 'reasoned-empty') {
        return (
          <View style={styles.reasonedEmpty}>
            <Text style={styles.cravesSub}>
              Nothing in your Craves fits right now — try Search to find something new.
            </Text>
          </View>
        );
      }

      if (row.kind === 'reasoned-card') {
        return (
          <View style={styles.rowSpacer}>
            <PlaceCardCompact
              place={row.card.place}
              craveRole={row.card.role}
              onPress={() => {
                logRecommendationEvent({
                  surface: 'craves',
                  event_type: 'click',
                  place_id: row.card.place.id,
                  position: row.position,
                  rank_percentile: row.card.place.rank_percentile,
                  city_id: row.card.place.city_id ?? null,
                  decision_role: row.card.role,
                });
                router.push(`/place/${row.card.place.id}?reason_role=${row.card.role}&reason_source=craves`);
              }}
              onPressIn={() => prefetchPlace(row.card.place.id)}
            />
          </View>
        );
      }

      if (row.kind === 'cluster-header') {
        return (
          <SectionHeader
            label={row.cluster.label}
            subtext={row.cluster.subtext}
            count={row.cluster.items.length}
          />
        );
      }

      if (row.kind === 'cluster-item') {
        return (
          <View style={styles.rowSpacer}>
            <PlaceCardCompact
              place={row.item}
              visited={row.item.visited}
              hasNotes={!!row.item.notes}
              onPress={() => {
                logRecommendationEvent({
                  surface: 'craves',
                  event_type: 'click',
                  place_id: row.item.id,
                  position: row.position,
                  rank_percentile: row.item.rank_percentile,
                  city_id: row.item.city_id ?? null,
                });
                router.push(`/place/${row.item.id}`);
              }}
              onPressIn={() => prefetchPlace(row.item.id)}
            />
          </View>
        );
      }

      if (row.kind === 'full-list-header') {
        return (
          <View style={styles.cravesHeader}>
            <Text style={styles.cravesTitle}>All saves</Text>
          </View>
        );
      }

      if (row.kind === 'save') {
        return (
          <View style={styles.rowSpacer}>
            <PlaceCardCompact
              place={row.item}
              visited={row.item.visited}
              hasNotes={!!row.item.notes}
              onPress={() => {
                logRecommendationEvent({
                  surface: 'craves',
                  event_type: 'click',
                  place_id: row.item.id,
                  position: row.position,
                  rank_percentile: row.item.rank_percentile,
                  city_id: row.item.city_id ?? null,
                });
                router.push(`/place/${row.item.id}`);
              }}
              onPressIn={() => prefetchPlace(row.item.id)}
              rightAction={
                <TouchableOpacity
                  onPress={() => {
                    if (!user) return;
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    // Craves Screen Contract §17: remove now requires
                    // confirmation -- there was previously no
                    // confirmation step at all before this deleted a
                    // save outright.
                    Alert.alert(
                      `Remove ${row.item.name}?`,
                      "This removes it from your Craves. You can save it again anytime.",
                      [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Remove',
                          style: 'destructive',
                          onPress: async () => {
                            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                            const err = await removeSave(row.item.id, user.id, {
                              surface: 'craves',
                              rank_percentile: row.item.rank_percentile,
                              city_id: row.item.city_id ?? null,
                            });
                            toast(err ?? 'Removed from Saves');
                          },
                        },
                      ],
                    );
                  }}
                  style={styles.removeBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel={`Remove ${row.item.name} from saves`}
                  accessibilityRole="button"
                >
                  <Ionicons name="close" size={18} color={Colors.textSecondary} />
                </TouchableOpacity>
              }
            />
          </View>
        );
      }

      if (row.kind === 'section') {
        return (
          <View style={styles.cravesHeader}>
            <Text style={styles.cravesTitle}>{row.section === 'craves' ? 'Craves' : 'Added'}</Text>
            <Text style={styles.cravesSub}>
              {row.section === 'craves'
                ? "Places you've craved, tracked by CRAVE"
                : 'Places you typed in by name'}
            </Text>
          </View>
        );
      }

      if (row.kind === 'craves-loading' || row.kind === 'place-saves-loading') {
        return <ActivityIndicator color={Colors.brand} style={styles.sectionSpinner} />;
      }

      if (row.kind === 'craves-error' || row.kind === 'place-saves-error') {
        const isCravesError = row.kind === 'craves-error';
        return (
          <TouchableOpacity
            style={styles.inlineError}
            onPress={() => void (isCravesError ? loadCraves() : loadPlaceSaves())}
            accessibilityRole="button"
            accessibilityLabel={isCravesError ? 'Retry loading Craves' : 'Retry loading added places'}
          >
            <Text style={styles.cravesSub}>
              {`${(isCravesError ? cravesError : placeSavesError) ?? (isCravesError ? "Couldn't load Craves right now." : "Couldn't load added places right now.")} Tap to retry.`}
            </Text>
          </TouchableOpacity>
        );
      }

      if (row.kind === 'crave') {
        return (
          <View style={styles.craveRow}>
            {row.item.thumbnail_url ? (
              <Image
                source={withImageWidth(row.item.thumbnail_url, AVATAR_IMAGE_WIDTH)}
                style={styles.craveThumb}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            ) : null}
            <View style={styles.craveMeta}>
              <Text style={styles.craveName} numberOfLines={1}>
                {row.item.parsed_place_name ?? row.item.url}
              </Text>
              <Text style={row.item.matched_place_id ? styles.craveStatusMatched : styles.craveStatusPending}>
                {row.item.matched_place_id ? '● Matched' : 'Searching…'}
                {row.item.author_name ? `  ·  @${row.item.author_name}` : ''}
              </Text>
            </View>
            {row.item.matched_place_id ? (
              <TouchableOpacity
                style={styles.craveOpenBtn}
                onPress={() => {
                  logRecommendationEvent({
                    surface: 'craves',
                    event_type: 'click',
                    place_id: row.item.matched_place_id!,
                    position: row.matchedPosition,
                  });
                  router.push(`/place/${row.item.matched_place_id!}`);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Open matched place for ${row.item.parsed_place_name ?? 'this place'}`}
              >
                <Text style={styles.craveViewBtn}>View →</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        );
      }

      return (
        <View style={styles.craveRow}>
          <View style={styles.craveMeta}>
            <Text style={styles.craveName} numberOfLines={1}>{row.item.place_name}</Text>
            <Text style={row.item.place_id ? styles.craveStatusMatched : styles.craveStatusPending}>
              {row.item.place_id ? '● Matched' : 'Searching…'}
            </Text>
          </View>
          {row.item.place_id ? (
            <TouchableOpacity
              style={styles.craveOpenBtn}
              onPress={() => {
                logRecommendationEvent({
                  surface: 'craves',
                  event_type: 'click',
                  place_id: row.item.place_id!,
                  position: row.matchedPosition,
                });
                router.push(`/place/${row.item.place_id!}`);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Open matched place for ${row.item.place_name}`}
            >
              <Text style={styles.craveViewBtn}>View →</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={styles.craveDeleteBtn}
            onPress={() => void handleDeletePlaceSave(row.item)}
            disabled={deletingPlaceSaveId === row.item.id}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${row.item.place_name} from your list`}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            {deletingPlaceSaveId === row.item.id ? (
              <ActivityIndicator size="small" color={Colors.textSecondary} />
            ) : (
              <Ionicons name="trash-outline" size={18} color={Colors.textSecondary} />
            )}
          </TouchableOpacity>
        </View>
      );
    },
    [router, prefetchPlace, removeSave, toast, user, loadCraves, loadPlaceSaves, handleDeletePlaceSave, deletingPlaceSaveId, cravesError, placeSavesError],
  );

  if (__DEV__) {
    console.log('[CRAVES] RENDER', {
      user: !!user,
      saves: saves.length,
      savesLoading,
      savesError,
      craves: craves.length,
      cravesLoading,
      cravesError,
      placeSaves: placeSaves.length,
      placeSavesLoading,
      placeSavesError,
    });
  }

  if (!user) {
    return (
      <>
        <EmptyState
          icon="person-circle-outline"
          title="Sign in to save places"
          body="Create a free account to build your Craves — places you save or share from TikTok, Instagram, and beyond."
          ctaLabel="Sign in"
          onCta={() => setAuthVisible(true)}
        />
        <AuthSheet visible={authVisible} onClose={() => setAuthVisible(false)} reason="craves" />
      </>
    );
  }

  if (savesLoading && saves.length === 0) {
    return (
      <View style={styles.list}>
        <SkeletonRowList count={4} />
      </View>
    );
  }

  if (savesError === 'auth_required' && saves.length === 0) {
    return (
      <>
        <EmptyState
          icon="person-circle-outline"
          title="Your session expired"
          body="Sign in again to see your saved places."
          ctaLabel="Sign in"
          onCta={() => setAuthVisible(true)}
        />
        <AuthSheet visible={authVisible} onClose={() => setAuthVisible(false)} reason="craves" />
      </>
    );
  }

  if (savesError && saves.length === 0) {
    return <ErrorState message={savesError} onRetry={() => void loadSaves(user.id)} />;
  }

  const shareBtn = (
    <TouchableOpacity
      style={styles.shareBtn}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        setShareVisible(true);
      }}
      accessibilityRole="button"
      accessibilityLabel="Share a link"
    >
      <Ionicons name="link-outline" size={16} color={Colors.brand} />
      <Text style={styles.shareBtnText}>Share a link</Text>
    </TouchableOpacity>
  );

  const mapBtn = (
    <TouchableOpacity
      style={styles.shareBtn}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        setRequestSavedMapView();
        router.push('/(tabs)/map');
      }}
      accessibilityRole="button"
      accessibilityLabel="View your saved places on the map"
    >
      <Ionicons name="map-outline" size={16} color={Colors.brand} />
      <Text style={styles.shareBtnText}>Map</Text>
    </TouchableOpacity>
  );

  const handleShareSubmitted = (mode: 'link' | 'name' | 'suggest') => {
    // A suggestion has no visible record of its own (HitlistSuggestion is
    // write-only -- see src/api/crave.ts's suggestPlace) and doesn't feed
    // loadPlaceSaves()'s list; it only ever contributes to that place's
    // DiscoveryCandidate confidence alongside everyone else's signals, so
    // the copy says that explicitly instead of implying a save just
    // happened.
    if (mode === 'suggest') {
      toast("Thanks — the more people suggest this place, the sooner we'll add it.");
      return;
    }
    toast("Got it — we'll match this to a place shortly.");
    void loadCraves();
    void loadPlaceSaves();
  };

  const secondarySettledForCurrentUser =
    cravesLoadedForUserId === user.id &&
    placeSavesLoadedForUserId === user.id &&
    !cravesLoading &&
    !placeSavesLoading;

  if (
    saves.length === 0 &&
    craves.length === 0 &&
    placeSaves.length === 0 &&
    secondarySettledForCurrentUser &&
    !cravesError &&
    !placeSavesError
  ) {
    return (
      <>
        <EmptyState
          icon="bookmark-outline"
          title="Start your food memory"
          body="Save places you want to visit, or share a TikTok/Instagram link and we'll find the place."
          ctaLabel="Share a link"
          onCta={() => setShareVisible(true)}
        />
        <ShareLinkSheet
          visible={shareVisible}
          onClose={() => setShareVisible(false)}
          onSubmitted={handleShareSubmitted}
        />
      </>
    );
  }

  return (
    <View style={styles.container}>
      <FlashList
        data={rows}
        keyExtractor={(row, index) => {
          switch (row.kind) {
            case 'save': return `save-${row.item.id}`;
            case 'crave': return `crave-${row.item.id}`;
            case 'place-save': return `place-save-${row.item.id}`;
            case 'section': return `section-${row.section}`;
            case 'cluster-header': return `cluster-header-${row.cluster.id}`;
            case 'cluster-item': return `cluster-item-${row.cluster.id}-${row.item.id}`;
            default: return `${row.kind}-${index}`;
          }
        }}
        getItemType={(row) => row.kind}
        viewabilityConfig={VIEWABILITY_CONFIG}
        onViewableItemsChanged={onViewableItemsChanged}
        refreshControl={
          <RefreshControl
            refreshing={pullRefreshing}
            onRefresh={handlePullRefresh}
            tintColor={Colors.brand}
          />
        }
        renderItem={renderRow}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={styles.screenHeader}>
            <View style={styles.screenHeaderLeft}>
              <Text style={styles.screenTitle}>Saves</Text>
              {saves.length > 0 ? (
                <View style={styles.countBadge}>
                  <Text style={styles.countBadgeText}>{saves.length}</Text>
                </View>
              ) : null}
            </View>
            <View style={styles.screenHeaderActions}>
              {saves.length > 0 ? mapBtn : null}
              {shareBtn}
            </View>
          </View>
        }
      />
      <ShareLinkSheet
        visible={shareVisible}
        onClose={() => setShareVisible(false)}
        onSubmitted={handleShareSubmitted}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  list: { padding: Spacing.md, paddingBottom: Spacing.xxl },
  rowSpacer: { marginBottom: Spacing.sm },
  screenHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: Spacing.md,
  },
  screenHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  screenHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 44,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
  },
  shareBtnText: { fontSize: 13, fontWeight: '700', color: Colors.brand },
  screenTitle: { fontSize: 22, fontWeight: '800', color: Colors.text },
  countBadge: {
    backgroundColor: Colors.actionPrimary,
    borderRadius: Radius.full,
    minWidth: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xs,
  },
  countBadgeText: { color: Colors.text, fontSize: 11, fontWeight: '800' },
  removeBtn: {
    padding: Spacing.sm,
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cravesHeader: { paddingTop: Spacing.lg, paddingBottom: Spacing.sm },
  reasonedEmpty: { paddingVertical: Spacing.sm, paddingBottom: Spacing.md },
  cravesTitle: { fontSize: 20, fontWeight: '800', color: Colors.text },
  cravesSub: { fontSize: 12, color: Colors.textSecondary, marginTop: Spacing.xs },
  sectionSpinner: { marginVertical: Spacing.lg },
  inlineError: {
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: Spacing.sm,
    marginBottom: Spacing.sm,
  },
  craveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    backgroundColor: Colors.surface,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: Spacing.sm,
  },
  craveThumb: {
    width: 40,
    height: 40,
    borderRadius: Radius.sm,
    backgroundColor: Colors.surfaceElevated,
  },
  craveMeta: { flex: 1 },
  craveName: { color: Colors.text, fontSize: 14, fontWeight: '600' },
  craveStatusMatched: { fontSize: 12, marginTop: 2, color: Colors.success },
  craveStatusPending: { fontSize: 12, marginTop: 2, color: Colors.textSecondary },
  craveOpenBtn: {
    padding: 8,
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  craveViewBtn: { color: Colors.brand, fontSize: 13, fontWeight: '700' },
  craveDeleteBtn: {
    padding: 8,
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
